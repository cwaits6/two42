// The characters keep a name from reaching another item in secure storage; the
// length only has to fit a prefix and a profile id. No native import here, so a
// test's stand-in for the module refuses the names a phone refuses.
const NAME = /^[A-Za-z0-9_-]{1,64}$/;

export function checkedStateName(name: string): string {
  if (!NAME.test(name)) throw new Error("An MLS state name is up to 64 letters, digits, - and _.");
  return name;
}
