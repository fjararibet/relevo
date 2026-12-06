// Proveedor local exclusivo de los hijos de /demo: un turno de Pi, con carga reproducible.
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createCipheriv, createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { setImmediate as yieldCPU, setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";

export default function demoLocal(pi) {
  const tasks = JSON.parse(readFileSync(new URL("./demo.json", import.meta.url), "utf8"));
  const [name, algorithm, mib, passes] = tasks[Number(process.env.RELEVO_DEMO_INDEX)];
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  pi.registerProvider("relevo-demo", {
    baseUrl: "local://relevo", apiKey: "local", api: "relevo-demo-local",
    models: [{ id: "cpu-ram", name: "Carga local", reasoning: false, input: ["text"], cost, contextWindow: 8192, maxTokens: 256 }],
    streamSimple(model, _ctx, options) {
      const stream = createAssistantMessageEventStream();
      const msg = { role: "assistant", model: model.id, api: model.api, provider: model.provider,
        timestamp: Date.now(), content: [{ type: "text", text: "" }], stopReason: "stop",
        usage: { ...cost, totalTokens: 0, cost: { ...cost, total: 0 } } };
      async function run() {
        try {
          stream.push({ type: "start", partial: msg });
          stream.push({ type: "text_start", contentIndex: 0, partial: msg });
          // Mezclar bloques de alta entropía con registros repetidos, como en un volcado
          // estructurado. Todos se escriben y se vuelven a leer en cada pasada.
          const memory = Buffer.allocUnsafe(mib * 1024 * 1024);
          const block = Buffer.alloc(1024 * 1024);
          const seed = Buffer.alloc(32, Number(process.env.RELEVO_DEMO_INDEX) + 1);
          const record = Buffer.from("relevo|demo|" + name + "|registro|");
          const generator = createCipheriv("aes-256-ctr", seed, Buffer.alloc(16));
          for (let offset = 0; offset < memory.length; offset += block.length) {
            options?.signal?.throwIfAborted();
            if ((offset / block.length) % 4 === 0) generator.update(block).copy(memory, offset);
            else memory.fill(record, offset, offset + block.length);
            // Escalonar las páginas tocadas por los diez procesos durante el arranque.
            if ((offset + block.length) % (16 * block.length) === 0) {
              await delay(350, undefined, { signal: options?.signal });
            } else await yieldCPU();
          }
          generator.final();
          const marker = join(process.env.RELEVO_LIVE_DIR, "continuo");
          let cycle = 0, text;
          do {
            const hash = createHash(algorithm === "deflate" ? "sha256" : algorithm);
            for (let pass = 0; pass < passes; pass++) {
              for (let offset = 0; offset < memory.length; offset += 1024 * 1024) {
                options?.signal?.throwIfAborted();
                const chunk = memory.subarray(offset, offset + 1024 * 1024);
                hash.update(algorithm === "deflate" ? deflateRawSync(chunk) : chunk);
                await yieldCPU();
              }
            }
            cycle++;
            text = name + " · ciclo " + cycle + " completado · " + passes + " pasadas por " + mib + " MiB · " + hash.digest("hex");
            pi.events.emit("relevo:demo-progress", text);
          } while (existsSync(marker));
          msg.content[0].text = text;
          stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial: msg });
          stream.push({ type: "text_end", contentIndex: 0, content: text, partial: msg });
          stream.push({ type: "done", reason: "stop", message: msg });
        } catch (error) {
          msg.stopReason = options?.signal?.aborted ? "aborted" : "error";
          msg.errorMessage = error.message;
          stream.push({ type: "error", reason: msg.stopReason, error: msg });
        } finally { stream.end(); }
      }
      void run();
      return stream;
    },
  });
}
