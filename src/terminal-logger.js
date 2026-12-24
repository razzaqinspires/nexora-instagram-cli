const RESET = '\x1b[0m';
const ESC = '\x1b[';
function enabled(options = {}) {
  if (options.color !== undefined) return Boolean(options.color);
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(process.stdout.isTTY);
}
function hsvToRgb(h, s = 0.88, v = 1) {
  const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
  let rgb;
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  return rgb.map(value => Math.round((value + m) * 255));
}
export function rainbow(text, options = {}) {
  const color = options.color === undefined ? enabled() : Boolean(options.color);
  const phase = Number(options.phase || 0);
  const value = String(text ?? '');
  if (!color || !value) return value;
  const chars = [...value], denominator = Math.max(chars.length - 1, 1);
  return chars.map((char, index) => {
    const rgb = hsvToRgb((phase + index / denominator * 300) % 360);
    return ESC + '38;2;' + rgb[0] + ';' + rgb[1] + ';' + rgb[2] + 'm' + char + RESET;
  }).join('');
}
export function formatTerminalLine(input, options = {}) {
  const line = String(input ?? '')
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\\\)/g, '')
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '');
  const color = options.color === undefined ? enabled() : Boolean(options.color);
  if (!line || !color) return line;
  const stamp = line.match(/^(\[[^\]]{1,24}\])\s*(.*)$/);
  if (!stamp) return line;
  const first = stamp[1], rest = stamp[2];
  const timeLike = /^\[\d{1,2}:\d{2}/.test(first);
  const timestamp = timeLike ? ESC + '38;2;120;190;220m' + first + RESET : rainbow(first, options);
  const stage = rest.match(/^(\[[A-Z0-9 _-]{2,32}\])\s*(.*)$/);
  if (!stage) {
    if (!timeLike && /ERROR|FAIL|FATAL|STOP/.test(first)) return ESC + '38;2;255;95;110m' + first + RESET + (rest ? ' ' + rest : '');
    if (!timeLike && /WARN|BLOCK|DENY/.test(first)) return ESC + '38;2;255;190;75m' + first + RESET + (rest ? ' ' + rest : '');
    if (!timeLike && /OK|READY|SUCCESS|APPROVED/.test(first)) return ESC + '38;2;100;235;170m' + first + RESET + (rest ? ' ' + rest : '');
    return timestamp + ' ' + rest;
  }
  const tag = stage[1], message = stage[2], upper = tag.toUpperCase();
  let severity = '';
  if (/ERROR|FAIL|FATAL|STOP/.test(upper)) severity = ESC + '38;2;255;95;110m';
  else if (/WARN|BLOCK|DENY/.test(upper)) severity = ESC + '38;2;255;190;75m';
  else if (/OK|READY|SUCCESS|APPROVED/.test(upper)) severity = ESC + '38;2;100;235;170m';
  const coloredTag = severity ? severity + tag + RESET : rainbow(tag, { color: true, phase: 35 });
  return timestamp + ' ' + coloredTag + (message ? ' ' + message : '');
}
export function formatCommandForLog(command, args = []) {
  const safe = [];
  let redactNext = false;
  for (const raw of [command, ...args]) {
    const value = String(raw ?? '');
    if (redactNext) { safe.push('[REDACTED]'); redactNext = false; continue; }
    if (/^--?(?:password|passwd|token|cookie|secret|session)$/i.test(value)) { safe.push(value); redactNext = true; continue; }
    safe.push(value.replace(/((?:password|passwd|token|cookie|secret|session)=)[^\s]+/ig, '$1[REDACTED]'));
  }
  return safe.join(' ').slice(0, 320);
}
