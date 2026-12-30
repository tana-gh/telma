---
description: Load data saved by an older version of your app, and find conversions you forgot.
---

# Migrating saved data

Data saved in a browser outlives the version of the app that saved it. Before you change the shape of a store or a step, decide what happens to it.

## Converting old data

If you change definitions after data has been saved, the following is adjusted automatically.

- Added stores, and fields added to the state, are filled in with their initial values.
- Added scenarios start from their entry.
- Stores and scenarios that are no longer defined are dropped. Extra fields inside the state are left as they are.

When you change a name, a shape or a meaning, write a conversion in `migrate`.

```ts
type CheckoutV1 = {
  idle: {};
  confirming: { amount: number };
  paying: { amount: number };
};

const checkout = scenario<Checkout>("checkout", App, "idle", steps, {
  migrate: [
    // Takes a position in the previous shape and returns one in the current shape
    (old: Position<CheckoutV1>) =>
      old.step === "idle" ? old : { step: "idle", data: {} },
  ],
});

const Cart = store("cart", {
  state: { items: [] as Item[] },
  migrate: [
    (old: { items: string[] }) => ({ items: old.items.map((id) => ({ id, price: 0 })) }),
  ],
});
```

- Each time you change the shape, **append** a conversion. The length of the list is the version number, and only the conversions after the saved version are applied, in order. Never remove or reorder what you have added.
- A return value that doesn't match the current shape is a type error. However, for scenarios, and for stores whose state type is given explicitly, the connections between the steps in the middle aren't checked. Write return types on those functions.
- **Forgetting a conversion isn't a type error.** A step that no longer exists causes an error when loading, but if only the shape of the data differs, it is loaded as is. Use `telma shapes`, described next, to find what you forgot.
- **Renaming a store or a scenario makes it a different one, and the previous contents are dropped.** To carry them over, or to move data between stores, convert the data before passing it to `createApp`.
- If a conversion fails, or the data is from a version newer than the current definition, `createApp` throws an error. Your app decides whether to start from the beginning.

## Finding forgotten conversions

This records the shapes of the state and steps of the version you published in `telma.lock.json`, and compares them with the current code.

```sh
npx telma shapes src            # Compare. Run this in CI
npx telma shapes src --update   # Update the record
```

There is **one `telma.lock.json` per app**, created directly in the directory you specify. Even if your scenarios are spread over several files and directories, they all go into one. Commit it to Git. If there is already a record in a directory above or below, it reports an error instead of creating a new one.

| Change | Result |
|---|---|
| Added a field to the state or a step, removed a field, or widened a type | No conversion is needed. Record it with `--update` |
| Changed a field's type, removed a step, or added a field to a step's data | An error until you add a `migrate`, and the record can't be updated either |
| Added a `migrate` | Checks whether the argument of the first added step accepts the recorded shape |
| Renamed a store or a scenario | Tells you that the previous contents will be dropped. Not an error |

- The exit code is 1 even if the record is merely out of date, because publishing without recording would make it impossible to compare the next change correctly. It is 2 if a problem with the configuration or the types prevents checking.
- The record holds **the shapes of the published version**. If you change shapes many times before publishing, update the record when you publish. If you recorded a shape that was never published, use Git to go back to the published version of the file.
- It checks only the shapes of types. **It can't notice a change in meaning alone**, such as switching the unit from dollars to cents.
- The contents of `any` and `unknown`, and definitions whose name isn't a string written in place, can't be compared and are shown as a "Note". It also can't check whether a `migrate` whose argument is `any` accepts the recorded shape.
- Definitions are identified only by name, so one app can't contain stores or scenarios with the same name but different shapes.
- Moving a store to another parent, or changing where it is placed with `own`, also drops the previous contents, but this isn't reported.
- It requires `typescript` 7.1.2 or later, and doesn't work if `strictNullChecks` is turned off in `tsconfig.json`.
