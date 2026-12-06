import { readFileSync } from "node:fs";
import { createCipheriv, createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { setTimeout as delay } from "node:timers/promises";

const index = Number(process.argv[2]);
const [name, algorithm, mib, passes] = JSON.parse(readFileSync(new URL("./demo.json", import.meta.url), "utf8"))[index];
const blockSize = 1024 * 1024;
async function loadMemory() {
  const memory = Buffer.allocUnsafe(mib * blockSize);
  const block = Buffer.alloc(blockSize);
  const record = Buffer.from("relevo|demo|" + name + "|registro|");
  const generator = createCipheriv("aes-256-ctr", Buffer.alloc(32, index + 1), Buffer.alloc(16));
  for (let offset = 0; offset < memory.length; offset += blockSize) {
    if ((offset / blockSize) % 4 === 0) generator.update(block).copy(memory, offset);
    else memory.fill(record, offset, offset + blockSize);
    // Escalonar la carga cuando varios agentes recuperan un cupo a la vez.
    if ((offset + blockSize) % (16 * blockSize) === 0) await delay(350);
  }
  generator.final();
  return memory;
}

let memory;
process.on("disconnect", () => process.exit(0));
process.on("message", async () => {
  memory ??= await loadMemory();
  const hash = createHash(algorithm === "deflate" ? "sha256" : algorithm);
  for (let pass = 0; pass < passes; pass++) {
    for (let offset = 0; offset < memory.length; offset += blockSize) {
      const chunk = memory.subarray(offset, offset + blockSize);
      hash.update(algorithm === "deflate" ? deflateRawSync(chunk) : chunk);
    }
  }
  process.send(hash.digest("hex"));
});
