// One diagnostic line format for the terminal and the zgis dev overlay:
// file:line:column path: message
export function formatDiagnostic({ file, line, column, path, message }) {
  const where = file ? file + (line ? ':' + line + (column ? ':' + column : '') : '') + (path ? ' ' + path : '') : '';
  return (where ? where + ': ' : '') + message;
}
