/**
 * Validates XML against an official schema pack supplied on disk. The IRS and the
 * states do not let these packs be committed here, so their absence is its own
 * answer and never counts as valid.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { validateXML } from 'xmllint-wasm';

export type SchemaCheck =
  | { status: 'valid' }
  | { status: 'invalid'; errors: string[] }
  | { status: 'no_schema_pack' };

function readPack(dir: string): { fileName: string; contents: string }[] {
  let names: string[];
  try {
    names = readdirSync(dir, { recursive: true, encoding: 'utf8' });
  } catch {
    return [];
  }
  return names
    .filter(name => name.toLowerCase().endsWith('.xsd'))
    .map(name => ({ fileName: name.split(path.sep).join('/'), contents: readFileSync(path.join(dir, name), 'utf8') }));
}

export async function validateAgainstSchemaPack(
  xml: string,
  pack: { dir: string | undefined; entry: string },
): Promise<SchemaCheck> {
  const files = pack.dir ? readPack(pack.dir) : [];
  const entry = files.find(file => file.fileName === pack.entry);
  if (!entry) return { status: 'no_schema_pack' };
  try {
    const result = await validateXML({
      xml: [{ fileName: 'document.xml', contents: xml }],
      schema: [entry],
      preload: files.filter(file => file !== entry),
    });
    return result.valid
      ? { status: 'valid' }
      : { status: 'invalid', errors: result.errors.map(error => error.rawMessage.trim()) };
  } catch (error) {
    // A pack that will not compile (a missing include) must not pass.
    return { status: 'invalid', errors: [error instanceof Error ? error.message : String(error)] };
  }
}
