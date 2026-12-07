"use strict";

// Present the editor's existing form through Rikai's native modal. The document
// owns draft values, calendar navigation, browser constraints and submission.
function describeTournamentForm(form, choices) {
  function describe(el) {
    if (el.matches("datalist,[hidden]")) return null;
    if (el.matches(".field")) {
      const field = el.querySelector("input,button");
      const label = el.querySelector("span").textContent;
      if (field.dataset.choice) {
        const { items, value } = choices.get(field.dataset.choice);
        return {
          kind: "choice",
          key: field.dataset.choice,
          label,
          value,
          items,
          disabled: field.disabled,
        };
      }
      return {
        kind: "field",
        key: field.dataset.tv,
        label,
        value: field.value,
        disabled: field.disabled,
      };
    }
    if (el.matches(".check")) {
      const input = el.querySelector("input");
      return {
        kind: "toggle",
        key: input.dataset.tt,
        label: el.textContent,
        checked: input.checked,
        disabled: input.disabled,
      };
    }
    if (el.matches("button"))
      return {
        kind: "action",
        key: el.dataset.act,
        label: el.textContent.trim() || el.getAttribute("aria-label"),
        selected: el.getAttribute("aria-pressed") === "true",
      };
    if (
      el.matches(
        ".tn-dates,.twocol,.tn-player-grid,.line,.tn-calendar,.tn-lobby,.tn-lobby-row",
      )
    ) {
      const columns = el.matches(".tn-dates")
        ? 7
        : el.matches(".line,.tn-lobby-row")
          ? el.childElementCount
          : el.matches(".twocol,.tn-player-grid")
            ? 2
            : 1;
      return {
        kind: "group",
        columns,
        children: [...el.children].map(describe).filter(Boolean),
      };
    }
    return {
      kind: "text",
      label: el.textContent.trim(),
      muted: el.matches("small,.muted"),
    };
  }
  return {
    title: form.querySelector("h2").textContent,
    nodes: [...form.querySelector(".modalbody").children]
      .filter((e) => e.id !== "tn-error")
      .map(describe)
      .filter(Boolean),
    error: form.querySelector("#tn-error").textContent,
    submit: form.querySelector("[type=submit]")?.textContent || "",
    remove: !!form.querySelector("[data-act='tn:remove']"),
  };
}
