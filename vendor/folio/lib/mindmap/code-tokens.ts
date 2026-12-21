import type { NodeCodeToken } from "./types.js";

export interface CodeBlockPalette {
  bg: string;
  headerBg: string;
  border: string;
  fg: string;
  muted: string;
  accent: string;
  keyword: string;
  type: string;
  fn: string;
  string: string;
  number: string;
  comment: string;
  operator: string;
}

const LIGHT_PALETTE: CodeBlockPalette = {
  bg: "#eeece7",
  headerBg: "#e7e4dc",
  border: "#dcd9d0",
  fg: "#1e1d1a",
  muted: "#817c6e",
  accent: "#5064a5",
  keyword: "#43579c",
  type: "#246b75",
  fn: "#1c6685",
  string: "#3b6e29",
  number: "#a85d1a",
  comment: "#736e61",
  operator: "#595449",
};

const DARK_PALETTE: CodeBlockPalette = {
  bg: "#1f1e1b",
  headerBg: "#272521",
  border: "#3d3a33",
  fg: "#eae6dd",
  muted: "#999386",
  accent: "#8aa0ea",
  keyword: "#93a8f4",
  type: "#5cc2ce",
  fn: "#63bde0",
  string: "#8fc774",
  number: "#e39c57",
  comment: "#8f897b",
  operator: "#c4beb0",
};

export function getCodeBlockPalette(mode: "light" | "dark"): CodeBlockPalette {
  return mode === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
}

const KEYWORDS = new Set([
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "return",
  "goto",
  "struct",
  "typedef",
  "union",
  "enum",
  "class",
  "public",
  "private",
  "protected",
  "const",
  "let",
  "var",
  "static",
  "extern",
  "inline",
  "virtual",
  "template",
  "typename",
  "namespace",
  "using",
  "sizeof",
  "new",
  "delete",
  "def",
  "import",
  "export",
  "from",
  "as",
  "async",
  "await",
  "pass",
  "raise",
  "try",
  "except",
  "catch",
  "finally",
  "with",
  "yield",
  "lambda",
  "in",
  "of",
  "not",
  "and",
  "or",
  "select",
  "where",
  "group",
  "by",
  "order",
  "join",
  "on",
  "insert",
  "into",
  "values",
  "update",
  "set",
  "create",
  "table",
  "begin",
  "end",
  "procedure",
  "function",
  "interface",
  "type",
  "true",
  "false",
  "nullptr",
  "null",
  "NULL",
  "None",
  "True",
  "False",
  "this",
  "self",
]);

const TYPES = new Set([
  "void",
  "int",
  "long",
  "short",
  "char",
  "float",
  "double",
  "bool",
  "boolean",
  "number",
  "string",
  "unsigned",
  "signed",
  "size_t",
  "uint8_t",
  "uint16_t",
  "uint32_t",
  "uint64_t",
  "int32_t",
  "int64_t",
  "vector",
  "map",
  "set",
  "Promise",
  "Record",
  "Array",
]);

/** Lightweight synchronous tokenizer used as client fallback when Shiki tokens are not pre-computed. */
export function tokenizeMindMapCode(rawCode: string, lang = "plaintext"): NodeCodeToken[][] {
  const cleanLang = lang.trim().toLowerCase();
  const lines = rawCode.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  if (cleanLang === "plaintext" || cleanLang === "text") {
    return lines.map(line => (line ? [{ text: line }] : [{ text: " " }]));
  }

  let inBlockComment = false;
  return lines.map(line => {
    if (!line) return [{ text: " " }];
    const tokens: NodeCodeToken[] = [];
    let i = 0;

    while (i < line.length) {
      if (inBlockComment) {
        const endIdx = line.indexOf("*/", i);
        if (endIdx === -1) {
          tokens.push({
            text: line.slice(i),
            color: LIGHT_PALETTE.comment,
            darkColor: DARK_PALETTE.comment,
            fontStyle: "italic",
          });
          i = line.length;
        } else {
          tokens.push({
            text: line.slice(i, endIdx + 2),
            color: LIGHT_PALETTE.comment,
            darkColor: DARK_PALETTE.comment,
            fontStyle: "italic",
          });
          i = endIdx + 2;
          inBlockComment = false;
        }
        continue;
      }

      if (
        line.startsWith("//", i) ||
        ((cleanLang === "python" ||
          cleanLang === "bash" ||
          cleanLang === "sh" ||
          cleanLang === "yaml") &&
          line[i] === "#") ||
        (cleanLang === "sql" && line.startsWith("--", i))
      ) {
        tokens.push({
          text: line.slice(i),
          color: LIGHT_PALETTE.comment,
          darkColor: DARK_PALETTE.comment,
          fontStyle: "italic",
        });
        break;
      }

      if (line.startsWith("/*", i)) {
        inBlockComment = true;
        const endIdx = line.indexOf("*/", i + 2);
        if (endIdx === -1) {
          tokens.push({
            text: line.slice(i),
            color: LIGHT_PALETTE.comment,
            darkColor: DARK_PALETTE.comment,
            fontStyle: "italic",
          });
          break;
        }
        tokens.push({
          text: line.slice(i, endIdx + 2),
          color: LIGHT_PALETTE.comment,
          darkColor: DARK_PALETTE.comment,
          fontStyle: "italic",
        });
        i = endIdx + 2;
        inBlockComment = false;
        continue;
      }

      if (i === 0 && line.trimStart().startsWith("#") && cleanLang !== "python") {
        tokens.push({
          text: line,
          color: LIGHT_PALETTE.keyword,
          darkColor: DARK_PALETTE.keyword,
        });
        break;
      }

      const ch = line[i];
      if (ch === '"' || ch === "'" || ch === "`") {
        const quote = ch;
        let j = i + 1;
        while (j < line.length) {
          if (line[j] === "\\") {
            j += 2;
            continue;
          }
          if (line[j] === quote) {
            j += 1;
            break;
          }
          j += 1;
        }
        tokens.push({
          text: line.slice(i, j),
          color: LIGHT_PALETTE.string,
          darkColor: DARK_PALETTE.string,
        });
        i = j;
        continue;
      }

      if (/[0-9]/.test(ch)) {
        const match = /^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)/.exec(line.slice(i));
        const numText = match ? match[0] : ch;
        tokens.push({
          text: numText,
          color: LIGHT_PALETTE.number,
          darkColor: DARK_PALETTE.number,
        });
        i += numText.length;
        continue;
      }

      if (/[A-Za-z_]/.test(ch)) {
        const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(line.slice(i));
        const word = match ? match[0] : ch;
        const after = line.slice(i + word.length).trimStart();
        if (KEYWORDS.has(word) || KEYWORDS.has(word.toLowerCase())) {
          tokens.push({
            text: word,
            color: LIGHT_PALETTE.keyword,
            darkColor: DARK_PALETTE.keyword,
          });
        } else if (TYPES.has(word)) {
          tokens.push({
            text: word,
            color: LIGHT_PALETTE.type,
            darkColor: DARK_PALETTE.type,
          });
        } else if (after.startsWith("(")) {
          tokens.push({
            text: word,
            color: LIGHT_PALETTE.fn,
            darkColor: DARK_PALETTE.fn,
          });
        } else {
          tokens.push({ text: word });
        }
        i += word.length;
        continue;
      }

      if (/[+\-*/%=!<>&|^~?:;,.()[\]{}]/.test(ch)) {
        tokens.push({
          text: ch,
          color: LIGHT_PALETTE.operator,
          darkColor: DARK_PALETTE.operator,
        });
        i += 1;
        continue;
      }

      const spaceMatch = /^\s+/.exec(line.slice(i));
      const chunk = spaceMatch ? spaceMatch[0] : ch;
      tokens.push({ text: chunk });
      i += chunk.length;
    }

    return tokens.length > 0 ? tokens : [{ text: " " }];
  });
}
