import { box, extrude, MAX_EXTRUSION_POINTS } from './model.mjs';

const binary = new Map([
  ['==', [1, 0x07]], ['<', [2, 0x08]], ['>', [2, 0x09]],
  ['+', [3, 0x02]], ['-', [3, 0x03]],
  ['*', [4, 0x04]], ['/', [4, 0x05]], ['%', [4, 0x06]],
]);
const reserved = new Set([
  'module', 'export', 'fn', 'i32', 'let', 'if', 'else', 'while',
  'return', 'emit', 'input', 'model', 'Model', 'box', 'memPages', 'memGrow', 'memRead', 'memWrite', 'throw', 'try', 'catch', 'finally',
]);

export class CompileError extends Error {
  constructor(source, offset, message, filename) {
    const lines = source.slice(0, offset).split('\n');
    const line = lines.length;
    const column = lines.at(-1).length + 1;
    super(filename + ':' + line + ':' + column + ': ' + message);
    Object.assign(this, { name: 'CompileError', line, column, filename });
  }
}

export function compile(source, { filename = '<source>' } = {}) {
  let offset = 0;
  const bytes = [];
  const models = new Map();
  const scopes = [new Map()];
  let localCount = 0;
  let current;
  let expressionDepth = 0;
  let controls = { emitReturn: () => emit(0x30), emitThrow: () => emit(0x35) };
  const pattern = /\s+|\/\/[^\n]*|[A-Za-z_][A-Za-z_0-9]*|[0-9]+(?:\.[0-9]+)?|==|[+*\/%<>=().,{};:\-]/y;

  function fail(message, at = current.offset) {
    throw new CompileError(source, at, message, filename);
  }

  function advance() {
    const previous = current;
    while (offset < source.length) {
      pattern.lastIndex = offset;
      const match = pattern.exec(source);
      if (!match) fail('지원하지 않는 문자입니다.', offset);
      const start = offset;
      offset = pattern.lastIndex;
      if (/^\s/.test(match[0]) || match[0].startsWith('//')) continue;
      current = { value: match[0], offset: start };
      return previous;
    }
    current = { value: null, offset };
    return previous;
  }

  function accept(token) {
    if (current.value !== token) return false;
    advance();
    return true;
  }

  function expect(token) {
    if (!accept(token)) fail("'" + token + "'이 필요합니다.");
  }

  function identifier() {
    if (!/^[A-Za-z_]/.test(current.value ?? '') || reserved.has(current.value)) {
      fail('식별자가 필요합니다.');
    }
    return advance();
  }

  function integer(max) {
    if (!/^[0-9]+$/.test(current.value ?? '')) fail('정수 리터럴이 필요합니다.');
    const value = Number(current.value);
    if (!Number.isSafeInteger(value) || value > max) fail('정수 범위를 벗어났습니다.');
    advance();
    return value;
  }

  function emit(...values) {
    if (bytes.length + values.length > 65_536) fail('바이트코드 길이 한도를 넘었습니다.');
    bytes.push(...values);
  }

  function le32(value) {
    return [value & 255, (value >>> 8) & 255, (value >>> 16) & 255, value >>> 24];
  }

  function jump(opcode) {
    emit(opcode, 0, 0, 0, 0);
    return bytes.length - 4;
  }

  function patch(position, target) {
    const encoding = le32(target);
    for (let index = 0; index < encoding.length; index++) {
      bytes[position + index] = encoding[index];
    }
  }

  function allocate(at = current.offset) {
    if (localCount >= 64) fail('지역 변수 한도를 넘었습니다.', at);
    return localCount++;
  }

  function resolve(token) {
    for (const scope of scopes.toReversed()) {
      if (scope.has(token.value)) return scope.get(token.value);
    }
    fail("선언을 찾을 수 없습니다. '" + token.value + "'", token.offset);
  }

  function atom() {
    if (accept('(')) {
      expression();
      expect(')');
    } else if (accept('-')) {
      emit(0x01, ...le32(-integer(2_147_483_648)));
    } else if (/^[0-9]/.test(current.value ?? '')) {
      emit(0x01, ...le32(integer(2_147_483_647)));
    } else if (accept('input')) {
      expect('(');
      emit(0x12, integer(63));
      expect(')');
    } else if (accept('memPages')) {
      expect('(');
      expect(')');
      emit(0x31);
    } else if (current.value === 'memGrow' || current.value === 'memRead') {
      const method = advance().value;
      expect('(');
      expression();
      expect(')');
      emit(method === 'memGrow' ? 0x32 : 0x33);
    } else {
      emit(0x10, resolve(identifier()));
    }
  }

  function expression(minimum = 1) {
    if (++expressionDepth > 64) fail('식 중첩 한도를 넘었습니다.');
    atom();
    while (binary.has(current.value)) {
      const [precedence, opcode] = binary.get(current.value);
      if (precedence < minimum) break;
      advance();
      expression(precedence + 1);
      emit(opcode);
    }
    expressionDepth--;
  }

  function block(binding) {
    expect('{');
    if (scopes.length >= 64) fail('블록 중첩 한도를 넘었습니다.');
    const scope = new Map();
    if (binding) scope.set(binding.name, binding.slot);
    scopes.push(scope);
    let returns = false;
    while (!accept('}')) {
      if (current.value === null) fail("블록 끝에 '}'가 필요합니다.");
      if (returns) fail('실행할 수 없는 문장입니다.');
      returns = statement();
    }
    scopes.pop();
    return returns;
  }

  function protectedBlock() {
    const enclosing = controls;
    const completion = allocate();
    const value = allocate();
    const cleanupJumps = [];
    const catchJumps = [];
    emit(0x01, ...le32(0), 0x11, value);

    function leave(kind) {
      if (kind !== 0) emit(0x11, value);
      emit(0x01, ...le32(kind), 0x11, completion);
      cleanupJumps.push(jump(0x20));
    }

    controls = {
      emitReturn: () => leave(1),
      emitThrow() {
        emit(0x11, value);
        catchJumps.push(jump(0x20));
      },
    };
    const tryReturns = block();
    if (!tryReturns) leave(0);
    for (const offset of catchJumps) patch(offset, bytes.length);

    controls = { emitReturn: () => leave(1), emitThrow: () => leave(2) };
    const hasCatch = accept('catch');
    let catchReturns = true;
    if (hasCatch) {
      expect('(');
      const name = identifier().value;
      expect(')');
      const slot = allocate();
      emit(0x10, value, 0x11, slot);
      catchReturns = block({ name, slot });
      if (!catchReturns) leave(0);
    } else {
      emit(0x10, value);
      leave(2);
    }

    for (const offset of cleanupJumps) patch(offset, bytes.length);
    controls = enclosing;
    const hasFinally = accept('finally');
    if (!hasCatch && !hasFinally) fail("'catch' 또는 'finally'가 필요합니다.");
    if (hasFinally && block()) return true;

    emit(0x10, completion, 0x01, ...le32(1), 0x07);
    const checkThrow = jump(0x21);
    emit(0x10, value);
    enclosing.emitReturn();
    patch(checkThrow, bytes.length);
    emit(0x10, completion, 0x01, ...le32(2), 0x07);
    const normal = jump(0x21);
    emit(0x10, value);
    enclosing.emitThrow();
    patch(normal, bytes.length);

    const terminal = tryReturns && catchReturns;
    if (terminal) {
      // The verifier treats every branch as reachable. Trap if an impossible
      // completion reaches the end of an always-terminating protected block.
      emit(0x01, ...le32(0), 0x35);
    }
    return terminal;
  }

  function statement() {
    if (accept('let')) {
      const name = identifier();
      const scope = scopes.at(-1);
      if (scope.has(name.value)) fail('이미 선언된 변수입니다.', name.offset);
      const slot = allocate(name.offset);
      if (accept(':')) expect('i32');
      expect('=');
      expression();
      expect(';');
      scope.set(name.value, slot);
      emit(0x11, slot);
    } else if (accept('return')) {
      expression();
      expect(';');
      controls.emitReturn();
      return true;
    } else if (accept('throw')) {
      expression();
      expect(';');
      controls.emitThrow();
      return true;
    } else if (accept('try')) {
      return protectedBlock();
    } else if (accept('memWrite')) {
      expect('(');
      expression();
      expect(',');
      expression();
      expect(')');
      expect(';');
      emit(0x34);
    } else if (accept('emit')) {
      expect('(');
      const channel = integer(255);
      expect(',');
      expression();
      expect(')');
      expect(';');
      emit(0x13, channel);
    } else if (accept('if')) {
      expression();
      const alternate = jump(0x21);
      const thenReturns = block();
      if (!accept('else')) {
        patch(alternate, bytes.length);
        return false;
      }
      const end = thenReturns ? null : jump(0x20);
      patch(alternate, bytes.length);
      const elseReturns = block();
      if (end !== null) patch(end, bytes.length);
      return thenReturns && elseReturns;
    } else if (accept('while')) {
      const start = bytes.length;
      expression();
      const end = jump(0x21);
      if (!block()) emit(0x20, ...le32(start));
      patch(end, bytes.length);
    } else {
      const local = resolve(identifier());
      expect('=');
      expression();
      expect(';');
      emit(0x11, local);
    }
    return false;
  }

  function decimal({ signed = false } = {}) {
    const sign = signed && accept('-') ? -1 : 1;
    if (!/^\d+(?:\.\d+)?$/.test(current.value ?? '')) {
      fail(signed ? '좌표 리터럴이 필요합니다.' : '양수인 길이가 필요합니다.');
    }
    return sign * Number(advance().value);
  }

  function modelValue() {
    if (accept('box')) {
      expect('(');
      const width = decimal();
      expect(',');
      const height = decimal();
      expect(',');
      const depth = decimal();
      expect(')');
      return box(width, height, depth);
    }
    // Keep the new names contextual so existing .zs identifiers still compile.
    if (accept('extrude')) {
      expect('(');
      const depth = decimal();
      const points = [];
      while (accept(',')) {
        if (points.length >= MAX_EXTRUSION_POINTS) fail('돌출 모델의 점은 최대 64개입니다.');
        expect('point');
        expect('(');
        const x = decimal({ signed: true });
        expect(',');
        const y = decimal({ signed: true });
        expect(')');
        points.push([x, y]);
      }
      expect(')');
      return extrude(depth, points);
    }
    fail('모델 생성식에는 box 또는 extrude가 필요합니다.');
  }

  function model() {
    const name = identifier();
    if (models.has(name.value)) fail('이미 선언된 모델입니다.', name.offset);
    if (models.size >= 128) fail('모델 개수 한도를 넘었습니다.', name.offset);
    expect('(');
    expect(')');
    expect(':');
    expect('Model');
    expect('{');
    expect('return');
    const extrusion = current.value === 'extrude';
    let result;
    try {
      result = modelValue();
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      fail(extrusion
        ? '돌출 모델은 0.001~1000000m 깊이와 볼록 윤곽의 유효한 점 3~64개가 필요합니다.'
        : '길이는 0.001m 이상 1000000m 이하여야 합니다.', name.offset);
    }
    expect(';');
    expect('}');
    models.set(name.value, result);
  }

  if (typeof source !== 'string') throw new TypeError('source must be a string');
  if (source.length > 262_144) fail('소스 길이 한도를 넘었습니다.', 0);
  advance();
  expect('module');
  const moduleParts = [identifier().value];
  while (accept('.')) moduleParts.push(identifier().value);
  expect(';');
  let mainDeclared = false;
  while (current.value !== null) {
    expect('export');
    if (accept('model')) {
      model();
      continue;
    }
    expect('fn');
    const entry = identifier();
    if (entry.value !== 'main') fail('진입 함수 이름은 main이어야 합니다.', entry.offset);
    if (mainDeclared) fail('main이 이미 선언되었습니다.', entry.offset);
    mainDeclared = true;
    expect('(');
    expect(')');
    expect(':');
    expect('i32');
    if (!block()) fail('main의 모든 코드 경로에는 반환값이 필요합니다.');
  }
  if (!mainDeclared) fail('main 진입 함수가 필요합니다.');
  return { moduleId: moduleParts.join('.'), bytecode: Uint8Array.from(bytes), models };
}
