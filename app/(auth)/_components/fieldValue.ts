/** What a form's field holds, by its id: a password field has no name for FormData to read. */
export function fieldValue(form: HTMLFormElement, id: string): string {
  return (form.elements.namedItem(id) as HTMLInputElement).value;
}
