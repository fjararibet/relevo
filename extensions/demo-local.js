// Proveedor local exclusivo de los hijos de /demo: un turno de Pi, con carga reproducible.
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { fork } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";

export default function demoLocal(pi) {
  const tasks = JSON.parse(readFileSync(new URL("./demo.json", import.meta.url), "utf8"));
  const index = Number(process.env.RELEVO_DEMO_INDEX);
  const [name, , mib, passes] = tasks[index];
  let worker;
  let cycle = 0;
  async function releaseMemory() {
    const previous = worker;
    worker = undefined;
    if (previous && previous.exitCode === null && previous.signalCode === null) {
      const closed = once(previous, "close");
      previous.kill();
      await closed;
    }
  }
  pi.events.on("relevo:demo-en-cola", releaseMemory);
  pi.on("agent_settled", releaseMemory);
  pi.on("session_shutdown", releaseMemory);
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
          options?.signal?.throwIfAborted();
          worker ??= fork(new URL("./demo-worker.mjs", import.meta.url), [String(index)], {
            execArgv: [], stdio: ["ignore", "ignore", "inherit", "ipc"],
          });
          const stop = new AbortController();
          const signal = options?.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal;
          const exited = () => stop.abort(Error("El proceso de carga terminó durante el ciclo."));
          const active = worker;
          active.once("exit", exited);
          let digest;
          try {
            const result = once(active, "message", { signal });
            active.send("cycle");
            [digest] = await result;
          } finally {
            active.off("exit", exited);
          }
          cycle++;
          const text = name + " · ciclo " + cycle + " completado · " + passes + " pasadas por " + mib + " MiB · " + digest;
          pi.events.emit("relevo:demo-progress", text);
          msg.content[0].text = text;
          stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial: msg });
          stream.push({ type: "text_end", contentIndex: 0, content: text, partial: msg });
          stream.push({ type: "done", reason: "stop", message: msg });
        } catch (error) {
          await releaseMemory();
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
