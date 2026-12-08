export type ExchangeResponse =
  | { next: string }
  | { confirm: { email: string } }
  | { error: string; login: string };
