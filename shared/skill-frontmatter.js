// SPDX-License-Identifier: AGPL-3.0-only
// Frontmatter YAML simple d'un SKILL.md (name, description…), lu et modifié côté serveur comme dans le navigateur.
export function unquoteYaml(value) {
  const text = String(value).trim();
  if (/^".*"$/.test(text)) { try { return JSON.parse(text); } catch { return text.slice(1, -1); } }
  if (/^'.*'$/.test(text)) return text.slice(1, -1).replace(/''/g, "'");
  return text;
}

export function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ""));
  const fields = {};
  if (!match) return fields;
  const lines = match[1].split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const field = /^([A-Za-z_-]+):\s*(.*)$/.exec(lines[index]);
    if (!field) continue;
    // Valeur sur plusieurs lignes (« | » ou « > ») : lignes indentées qui suivent.
    if (/^[|>][+-]?$/.test(field[2].trim())) {
      const block = [];
      while (index + 1 < lines.length && (/^\s+\S/.test(lines[index + 1]) || !lines[index + 1].trim())) block.push(lines[(index += 1)].trim());
      fields[field[1]] = block.join(field[2].trim().startsWith(">") ? " " : "\n").trim();
    } else fields[field[1]] = unquoteYaml(field[2]);
  }
  return fields;
}

function yamlScalar(value) {
  const text = String(value ?? "").replace(/[\r\n]+/g, " ").trim();
  return !text || /^[\w À-ÿ.,()'/+-]*$/.test(text) && !/^['-]/.test(text) ? text : JSON.stringify(text);
}

export function splitFrontmatter(text) {
  // Le groupe facultatif accepte aussi un frontmatter vide (« ---\n--- »).
  const match = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(\r?\n|$)/.exec(String(text ?? ""));
  return match ? { head: match[1] ?? "", body: String(text).slice(match[0].length) } : { head: null, body: String(text ?? "") };
}

// Remplace ou ajoute des champs simples du frontmatter sans toucher aux autres (allowed-tools, etc.).
export function setFrontmatter(text, fields) {
  const { head, body } = splitFrontmatter(text);
  const lines = head ? head.split(/\r?\n/) : [];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const start = lines.findIndex((line) => line.startsWith(`${key}:`));
    const line = `${key}: ${yamlScalar(value)}`;
    if (start < 0) { lines.push(line); continue; }
    let end = start + 1;
    while (end < lines.length && (/^\s+\S/.test(lines[end]) || !lines[end].trim())) end += 1;
    lines.splice(start, end - start, line);
  }
  return `---\n${lines.join("\n")}\n---\n${body.startsWith("\n") || !body ? body : `\n${body}`}`;
}

