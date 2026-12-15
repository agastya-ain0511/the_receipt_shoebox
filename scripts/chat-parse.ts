/** Splits "/photo <path> <caption>", allowing quoted paths and Finder drag-and-drop paths (My\ Receipt.jpg). */
export function parsePhoto(rest: string): { path: string; caption: string } {
  const s = rest.trim();
  let path = "";
  let i = 0;
  if (s[0] === "'" || s[0] === '"') {
    const end = s.indexOf(s[0], 1);
    path = s.slice(1, end === -1 ? undefined : end);
    i = end === -1 ? s.length : end + 1;
  } else {
    for (; i < s.length; i++) {
      if (s[i] === "\\" && i + 1 < s.length) {
        path += s[++i];
        continue;
      }
      if (/\s/.test(s[i]!)) break;
      path += s[i];
    }
  }
  if (path.startsWith("~/")) path = `${process.env.HOME}${path.slice(1)}`;
  return { path, caption: s.slice(i).trim() };
}
