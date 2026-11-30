import { expect } from "vitest";

const CONTROLS = "input, textarea, select, button, [role=combobox], [role=radiogroup], [role=checkbox], [role=switch]";

function isRequired(el: Element | null): boolean {
  return !!el && (el.hasAttribute("required") || el.getAttribute("aria-required") === "true");
}

/**
 * Asserts the required-field convention on rendered DOM: a "* Required"
 * legend exactly when a required mark is on screen, the legend ahead of every
 * control, and each starred label's control announced as required (the mark
 * itself is hidden from assistive tech, so the control's attribute is all a
 * screen reader has).
 */
export function expectRequiredConvention(root: ParentNode = document.body) {
  const marks = [...root.querySelectorAll('[data-slot="required-mark"]')].filter(
    (m) => !m.closest('[data-slot="required-legend"]'),
  );
  const legends = [...root.querySelectorAll('[data-slot="required-legend"]')];

  if (marks.length === 0) {
    expect(legends, "legend shown with no required field").toHaveLength(0);
    return;
  }
  expect(legends, "required field shown without exactly one legend").toHaveLength(1);
  const [legend] = legends;
  for (const control of root.querySelectorAll(CONTROLS)) {
    const after = legend.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(after, `control ${control.outerHTML.slice(0, 80)} comes before the legend`).toBeTruthy();
  }

  for (const mark of marks) {
    const label = mark.closest("label");
    if (label) {
      const control = label.htmlFor ? document.getElementById(label.htmlFor) : label.querySelector(CONTROLS);
      expect(isRequired(control), `"${label.textContent}" is starred but its control is not required`).toBe(true);
      continue;
    }
    const fieldset = mark.closest("fieldset");
    expect(fieldset, `mark in "${mark.parentElement?.textContent}" is in neither a label nor a fieldset`).not.toBeNull();
    const group = [fieldset!, ...fieldset!.querySelectorAll("*")];
    expect(group.some(isRequired), `"${fieldset!.querySelector("legend")?.textContent}" is starred but nothing in it is required`).toBe(true);
  }
}
