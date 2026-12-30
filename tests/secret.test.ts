import { describe, expect, test, vi } from "vitest";
import {
  command,
  createApp,
  event,
  isLost,
  reveal,
  run,
  scenario,
  secret,
  SecretLostError,
  store,
  when,
  type AppOptions,
  type Secret,
} from "../src/index.ts";
import { flush, reload } from "./helpers.ts";

const A = store("a", { state: { n: 0 } });
const Go = event("Go");
const Vault = store("vault", { state: { pin: secret(""), copy: null as Secret<string> | null } });
const Root = store("root", { children: [A, Vault] });
const create = (options: Partial<AppOptions> = {}) => createApp({ root: Root, ...options });
const SetPin = command("SetPin", Vault, (s, pin: Secret<string>) => {
  s.pin = pin;
});
const CopyPin = command("CopyPin", Vault, (s) => {
  s.copy = s.pin;
});

describe("secret", () => {
  test("keeps its contents when copied within the state, and never appears in saved data or the history text", () => {
    const app = create();
    app.trySend(SetPin, secret("1234"));
    app.trySend(CopyPin);
    expect(reveal(app.ask(Vault).copy!)).toBe("1234");
    expect(JSON.stringify(app.snapshot())).not.toContain("1234");
    expect(JSON.stringify(app.history)).not.toContain("1234");
    expect(`${app.ask(Vault).pin}`).toBe("[secret]");
  });

  test("restoring from saved data loses the contents, and revealing them is an error", () => {
    const first = create();
    first.trySend(SetPin, secret("1234"));
    const app = create({ snapshot: reload(first.snapshot()) });
    expect(isLost(app.ask(Vault).pin)).toBe(true);
    expect(() => reveal(app.ask(Vault).pin)).toThrow(SecretLostError);
    app.trySend(CopyPin);
    expect(isLost(app.ask(Vault).copy!)).toBe(true);
    // Saving again gives the same shape
    expect(reload(app.snapshot())).toEqual(reload(create({ snapshot: reload(app.snapshot()) }).snapshot()));
  });

  test("names that could be confused with the marker cannot be used", () => {
    const Bad = command("Bad", A, (s) => {
      (s as any).$secret = true;
    });
    expect(() => create().trySend(Bad)).toThrow("$secret");
  });

  test("a run with a secret in its arguments follows onRestore when restored", async () => {
    type S = { working: { pin: Secret<string> }; idle: {}; asking: {} };
    const task = vi.fn(async ({ pin }: { pin: Secret<string> }) => reveal(pin));
    const login = scenario<S>("login", Root, "idle", {
      idle: () => [when(Go).do(($) => $.to("working", { pin: $.ask(Vault).pin }))],
      working: ({ pin }) => [
        run(
          task,
          { pin },
          {
            ok: ($) => $.to("idle"),
            fail: ($) => $.to("idle"),
            onRestore: ($) => $.to("asking"),
          },
        ),
      ],
      asking: () => [],
    });
    const first = create({ scenarios: [login] });
    first.trySend(SetPin, secret("1234"));
    first.emit(Go);
    const snapshot = reload(first.snapshot());
    await expect(task.mock.results[0]!.value).resolves.toBe("1234");
    const app = create({ scenarios: [login], snapshot });
    await flush();
    expect(app.ask(login).step).toBe("asking");
    expect(task).toHaveBeenCalledTimes(1);
  });
});
