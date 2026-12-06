"use strict";

/*
 * Editor de la política de scheduling, compartido por el panel (`index.html`) y por Ciruela (`configuracion.html`).
 *
 * Cada página repite el marcado del formulario con los mismos `id` y `name`; la lógica vive aquí una sola vez.
 * El formulario necesita: `#recipe` y `#recipe-description`; los campos `priority`, `agingSeconds`, `preempt`,
 * `quantum`, `maxPreemptions` y `resume`; `#bands-editor` con `#bands` y `#add-band`; `#order` y `#order-status`;
 * `#reservations` y `#add-reservation`.
 *
 * Expone `PolicyEditor.create(form, { onEdit })` y `PolicyEditor.matchRecipe(recipes, policy)`.
 */
const PolicyEditor = (() => {
  const criterionLabels = {
    arrival: "Llegada", deadline: "Vencimiento más próximo", cache: "Caché que vence antes", leastSteps: "Menos pasos hechos",
  };

  function element(tag, props = {}, children = []) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  // Un campo vacío no es un 0: viaja como `null` y el servidor lo rechaza con su mensaje.
  function numeric(input) {
    return input.value === "" ? NaN : Number(input.value);
  }

  /** Receta equivalente a la política: ignora lo que no rige (tramos sin reparto ponderado, criterios tras la llegada). */
  function matchRecipe(recipes, policy) {
    const key = (p) => {
      const arrival = p.order.indexOf("arrival");
      return JSON.stringify([
        p.priority, p.priority === "weighted" ? p.bands.map((band) => [band.upTo, band.turns]) : [], p.agingSeconds,
        arrival === -1 ? p.order : p.order.slice(0, arrival), p.preempt, p.quantum, p.maxPreemptions, p.resume,
        p.reservations.map((reservation) => [reservation.slots, reservation.maxPriority]),
      ]);
    };
    const wanted = key(policy);
    return (recipes ?? []).find((recipe) => key(recipe.policy) === wanted);
  }

  /**
   * Conecta el formulario de política. `onEdit` se llama cada vez que la persona cambia algo, para que la página
   * deje de pisar el formulario con la política vigente hasta que se aplique o se descarte.
   */
  function create(form, { onEdit = () => {} } = {}) {
    const find = (id) => form.querySelector("#" + id);
    const fields = form.elements;
    const recipeSelect = find("recipe");
    const bandsEditor = find("bands-editor");
    const orderList = find("order");
    const orderItems = new Map();
    let recipes; // llegan del servidor con la primera respuesta

    /** Filas editables de números con texto intercalado: «[N] cupos solo para prioridad [X] o menor · Quitar». */
    function rowEditor(container, addButton, parts) {
      function add(values = {}) {
        const row = element("div", { className: "row" });
        for (const part of parts) {
          if (typeof part === "string") {
            row.append(element("span", { textContent: part }));
            continue;
          }
          const input = element("input", { type: "number", min: part.min, max: part.max, step: 1, required: true, value: values[part.key] ?? "" });
          input.dataset.key = part.key;
          input.setAttribute("aria-label", part.label);
          row.append(input);
        }
        const remove = element("button", { type: "button", className: "link quiet", textContent: "Quitar" });
        remove.addEventListener("click", () => {
          const neighbour = row.nextElementSibling ?? row.previousElementSibling;
          row.remove();
          (neighbour?.querySelector("input") ?? addButton).focus();
          changed();
        });
        row.append(remove);
        container.append(row);
        return row;
      }
      addButton.addEventListener("click", () => {
        add().querySelector("input").focus();
        changed();
      });
      return {
        set(list) {
          container.replaceChildren();
          list.forEach(add);
        },
        read: () => [...container.children].map((row) => Object.fromEntries(
          [...row.querySelectorAll("input")].map((input) => [input.dataset.key, numeric(input)]))),
      };
    }

    const bands = rowEditor(find("bands"), find("add-band"), [
      "Hasta prioridad", { key: "upTo", label: "Hasta prioridad", min: 0, max: 100 },
      "con", { key: "turns", label: "Turnos por ciclo", min: 1, max: 1000 }, "turnos por ciclo",
    ]);
    const reservations = rowEditor(find("reservations"), find("add-reservation"), [
      { key: "slots", label: "Cupos reservados", min: 1, max: 64 }, "cupos solo para prioridad",
      { key: "maxPriority", label: "Prioridad máxima de la reserva", min: 0, max: 99 }, "o menor",
    ]);

    function orderItem(criterion) {
      let item = orderItems.get(criterion);
      if (item) return item;
      const name = criterionLabels[criterion] ?? criterion;
      const buttons = [["Subir ", "↑", -1], ["Bajar ", "↓", 1]].map(([action, text, offset]) => {
        const button = element("button", { type: "button", textContent: text });
        button.setAttribute("aria-label", action + name);
        button.addEventListener("click", () => {
          // Se mueve el vecino, no esta fila: así el botón pulsado conserva el foco.
          if (offset < 0) item.after(item.previousElementSibling);
          else item.before(item.nextElementSibling);
          changed();
          if (button.disabled) buttons.find((other) => !other.disabled)?.focus();
          const position = [...orderList.children].indexOf(item) + 1;
          find("order-status").textContent = name + ": posición " + position + " de " + orderList.children.length + ".";
        });
        return button;
      });
      item = element("li", {}, [
        element("label", { className: "toggle" }, [element("input", { type: "checkbox", value: criterion }), name]),
        ...buttons,
      ]);
      orderItems.set(criterion, item);
      return item;
    }

    function read() {
      return {
        priority: fields.priority.value,
        bands: fields.priority.value === "weighted" ? bands.read() : [],
        agingSeconds: numeric(fields.agingSeconds),
        order: [...orderList.querySelectorAll("input:checked")].map((input) => input.value),
        preempt: fields.preempt.checked,
        quantum: numeric(fields.quantum),
        maxPreemptions: numeric(fields.maxPreemptions),
        resume: fields.resume.value,
        reservations: reservations.read(),
      };
    }

    /** Ajusta lo que depende de los campos: tramos visibles, campos sin efecto, botones del orden y receta mostrada. */
    function sync() {
      bandsEditor.hidden = bandsEditor.disabled = fields.priority.value !== "weighted";
      fields.quantum.disabled = fields.maxPreemptions.disabled = !fields.preempt.checked;
      let applies = true;
      const items = [...orderList.children];
      items.forEach((item, index) => {
        const box = item.querySelector("input");
        item.classList.toggle("unused", !(box.checked && applies));
        if (box.checked && box.value === "arrival") applies = false;
        const [up, down] = item.querySelectorAll("button");
        up.disabled = index === 0;
        down.disabled = index === items.length - 1;
      });
      const recipe = matchRecipe(recipes, read());
      recipeSelect.value = recipe?.id ?? "";
      find("recipe-description").textContent = recipe?.description ?? "Combinación propia: no coincide con ninguna receta.";
    }

    function fill(policy) {
      for (const name of ["priority", "agingSeconds", "quantum", "maxPreemptions", "resume"]) fields[name].value = policy[name];
      fields.preempt.checked = policy.preempt;
      bands.set(policy.bands);
      reservations.set(policy.reservations);
      // Primero los criterios incluidos, en su orden; después el resto, sin marcar.
      for (const criterion of [...policy.order, ...Object.keys(criterionLabels).filter((c) => !policy.order.includes(c))]) {
        const item = orderItem(criterion);
        item.querySelector("input").checked = policy.order.includes(criterion);
        orderList.append(item);
      }
      sync();
    }

    function changed() {
      onEdit();
      sync();
    }

    form.addEventListener("input", (event) => {
      if (event.target === recipeSelect) {
        onEdit();
        fill(recipes.find((recipe) => recipe.id === recipeSelect.value).policy);
        return;
      }
      // Al pasar a ponderada sin tramos, parte de los de la receta ponderada del servidor.
      if (event.target === fields.priority && event.target.value === "weighted" && !find("bands").children.length) {
        bands.set(recipes.find((recipe) => recipe.policy.priority === "weighted")?.policy.bands ?? []);
      }
      changed();
    });

    return {
      /** Rellena el formulario desde una política. No cuenta como edición. */
      fill,
      /** Política que describe el formulario, lista para `POST /api/policy`. */
      read,
      /** Recetas del servidor: se cargan una vez y pueblan el selector. */
      loadRecipes(list) {
        recipes = list;
        recipeSelect.append(...recipes.map((recipe) => element("option", { value: recipe.id, textContent: recipe.name })));
      },
      get recipes() { return recipes; },
      /** Receta equivalente a una política, o `undefined` si es una combinación propia. */
      matchRecipe: (policy) => matchRecipe(recipes, policy),
    };
  }

  return { create, matchRecipe };
})();
