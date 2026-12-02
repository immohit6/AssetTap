/** Client-safe PIN quality rules. A PIN is only a second factor next to the Employee ID, but obvious ones are still refused. */
const COMMON = new Set(["121212", "112233", "123123", "123321", "112211", "696969", "420420", "000111", "111000", "101010", "202020", "131313", "159753", "147258", "789456", "246810"]);

export function pinProblem(pin: string, employeeRef = ""): string | null {
  if (!/^\d{6}$/.test(pin)) return "Use exactly 6 digits.";
  if (/^(\d)\1{5}$/.test(pin)) return "That PIN is too easy to guess (all the same digit).";
  const d = [...pin].map(Number);
  const step = d.slice(1).map((n, i) => n - d[i]!);
  if (step.every((s) => s === 1) || step.every((s) => s === -1)) return "That PIN is too easy to guess (a run of numbers).";
  if (COMMON.has(pin) || /^(\d\d)\1\1$/.test(pin) || /^(\d{3})\1$/.test(pin)) return "That PIN is too easy to guess (a repeating pattern).";
  const ref = employeeRef.toLowerCase();
  if (ref && (ref.replace(/\D/g, "") === pin || ref.includes(pin))) return "Don't use your Employee ID as your PIN.";
  return null;
}
