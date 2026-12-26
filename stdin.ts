/** Every CLI enforces the byte limit before decoding. Never echo a parser error. */
export async function readText(): Promise<string> {
  if (process.stdin.isTTY) throw new Error();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new RangeError();
    chunks.push(chunk);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
}

export async function readJson(): Promise<unknown> {
  return JSON.parse(await readText());
}
