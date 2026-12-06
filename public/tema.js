(() => {
  const clave = 'relevo.tema';
  function aplicar(valor) {
    const claro = valor === 'claro';
    document.documentElement.dataset.tema = claro ? 'claro' : 'oscuro';
    const boton = document.querySelector('[data-cambiar-tema]');
    if (boton) boton.setAttribute('aria-pressed', String(claro));
  }
  let inicial;
  try { inicial = localStorage.getItem(clave); } catch {}
  aplicar(inicial);
  document.addEventListener('DOMContentLoaded', () => {
    const boton = document.querySelector('[data-cambiar-tema]');
    aplicar(document.documentElement.dataset.tema);
    boton.addEventListener('click', () => {
      const nuevo = document.documentElement.dataset.tema === 'claro' ? 'oscuro' : 'claro';
      aplicar(nuevo);
      try { localStorage.setItem(clave, nuevo); } catch {}
    });
  });
  window.addEventListener('storage', e => {
    if (e.key === clave || e.key === null) aplicar(e.newValue);
  });
})();
