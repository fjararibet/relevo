"use strict";
// Deck del pitch: escenas, teclas, reloj y notas. No habla con el scheduler; la demo real se muestra en el panel.
(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const lienzo = $("#lienzo");
  const escenas = [...document.querySelectorAll(".escena")];
  const numero = value => new Intl.NumberFormat("es-CL").format(value);

  function ajustar() {
    lienzo.style.setProperty("--escala", Math.min(innerWidth / 1920, innerHeight / 1080));
  }
  addEventListener("resize", ajustar);
  ajustar();

  // El almacenamiento del navegador puede faltar o estar bloqueado: nada depende de él.
  let equipo = "";
  try { equipo = JSON.parse(localStorage.getItem("relevo-pitch") || "{}").team || ""; } catch { /* sin almacenamiento */ }

  // ---------- Escenas ----------

  let actual = 0;
  let revelados = 0;
  const pasosDe = indice => [...escenas[indice].querySelectorAll(".paso")];
  const principales = escenas.filter(escena => !escena.hasAttribute("data-anexo")).length;

  function mostrar() {
    const escena = escenas[actual];
    escenas.forEach((item, indice) => item.classList.toggle("en", indice === actual));
    pasosDe(actual).forEach((paso, indice) => paso.classList.toggle("en", indice < revelados));
    $("#posicion").textContent = actual < principales ? (actual + 1) + " / " + principales : "anexo " + (actual - principales + 1);
    $("#equipo").textContent = equipo;
    $("#notas-panel").innerHTML = $(".notas", escena)?.innerHTML ?? "";
  }

  function ir(indice, pasos = 0) {
    const destino = Math.min(Math.max(indice, 0), escenas.length - 1);
    const cambia = destino !== actual;
    actual = destino;
    revelados = pasos === "todos" ? pasosDe(actual).length : pasos;
    mostrar();
    try { history.replaceState(null, "", "#" + escenas[actual].id); } catch { /* página incrustada: sin historial */ }
    if (cambia) alEntrar(escenas[actual]);
  }

  /** Cifras que cuentan hasta su valor al entrar a la escena. */
  function alEntrar(escena) {
    for (const cifra of escena.querySelectorAll("[data-cuenta]")) contar(cifra, 0, Number(cifra.dataset.cuenta), 1100);
  }
  function contar(elemento, desde, hasta, duracion) {
    const inicio = performance.now();
    const cuadro = ahora => {
      const avance = Math.min(1, (ahora - inicio) / duracion);
      elemento.textContent = numero(Math.round(desde + (hasta - desde) * (1 - Math.pow(1 - avance, 3))));
      if (avance < 1) requestAnimationFrame(cuadro);
    };
    requestAnimationFrame(cuadro);
  }

  function adelante() {
    partirReloj();
    if (revelados < pasosDe(actual).length) {
      revelados += 1;
      mostrar();
    } else if (actual !== principales - 1 && actual !== escenas.length - 1) ir(actual + 1);
  }
  function atras() {
    if (revelados > 0) {
      revelados -= 1;
      mostrar();
    } else ir(actual - 1, "todos");
  }
  /** Espacio: repite la animación de la escena, si tiene una; si no, avanza. */
  function accion() {
    const escena = escenas[actual];
    if (escena.dataset.accion !== "repetir") return adelante();
    escena.classList.remove("en");
    void escena.offsetWidth;
    escena.classList.add("en");
  }

  // ---------- Reloj ----------

  let partio = null;
  function partirReloj() {
    if (partio === null) partio = performance.now();
  }
  setInterval(() => {
    const total = partio === null ? 0 : Math.floor((performance.now() - partio) / 1000);
    $("#tiempo").textContent = Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
    $("#reloj").classList.toggle("pasado", total >= 180);
  }, 250);

  // ---------- Ajustes y teclas ----------

  const dialogo = $("#ajustes");
  const formulario = $("#ajustes-form");
  $("#ajustes-cerrar").addEventListener("click", () => dialogo.close());
  formulario.addEventListener("submit", () => {
    equipo = formulario.elements.team.value.trim();
    try { localStorage.setItem("relevo-pitch", JSON.stringify({ team: equipo })); } catch { /* sin almacenamiento */ }
    mostrar();
  });

  document.addEventListener("keydown", evento => {
    if (evento.target.closest?.("input, dialog")) return;
    if (evento.altKey || evento.ctrlKey || evento.metaKey || evento.shiftKey) return;
    const tecla = evento.key.toLowerCase();
    if (["arrowright", "pagedown"].includes(tecla)) { evento.preventDefault(); adelante(); }
    else if (["arrowleft", "pageup"].includes(tecla)) { evento.preventDefault(); atras(); }
    else if (tecla === " " || tecla === "enter") { evento.preventDefault(); if (!evento.repeat) accion(); }
    else if (tecla === "home") ir(0);
    else if (tecla === "end") ir(principales - 1, "todos");
    else if (/^[1-9]$/.test(tecla) && Number(tecla) <= escenas.length) ir(Number(tecla) - 1);
    else if (tecla === "0" && principales < escenas.length) ir(principales);
    else if (evento.repeat) return;
    else if (tecla === "a") { formulario.elements.team.value = equipo; dialogo.showModal(); }
    else if (tecla === "n") $("#notas-panel").hidden = !$("#notas-panel").hidden;
    else if (tecla === "t") partio = null;
    else if (tecla === "f") (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
  });

  // Sin teclado: tocar la derecha avanza y la izquierda retrocede.
  lienzo.addEventListener("click", evento => {
    if (evento.target.closest("dialog, button, a, input")) return;
    if (evento.clientX > innerWidth * 0.3) adelante();
    else atras();
  });

  const inicial = escenas.findIndex(escena => "#" + escena.id === location.hash);
  actual = inicial === -1 ? 0 : inicial;
  mostrar();
  alEntrar(escenas[actual]);
})();
