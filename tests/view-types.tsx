// Type checks of views. Not run; verified by typecheck.

import { bind, query, scenario } from "telmajs";
import { Switch, view, type AttributesOf, type Children } from "telmajs/dom";
import { Add, Data, double, Root } from "./views.ts";

export const Bound = view(() => (
  <p>
    {/* @ts-expect-error A boolean can't be value */}
    <input value={bind(Data, "on")} />
    {/* @ts-expect-error A string can't be checked */}
    <input checked={bind(Data, "text")} />
    {/* @ts-expect-error An attribute that can't be connected */}
    <input title={bind(Data, "text")} />
  </p>
));

// @ts-expect-error Views can't send commands. Emit an event
export const Sends = view(({ trySend }) => <button onClick={() => trySend(Add)} />);

export const types = () => {
  const page = query(Data, ({ n }) => (n ? "list" : (["edit", "confirm"] as const)[n]!));
  view(({ ask }) => (
    <div>
      {/* @ts-expect-error ask was forgotten */}
      <p>{double}</p>
      {/* @ts-expect-error The call was forgotten */}
      <p>{() => ask(double)}</p>
      {/* @ts-expect-error Wrong attribute name */}
      <p className="a" />
      {/* @ts-expect-error Wrong attribute type */}
      <button disabled="yes" />
      {/* @ts-expect-error Wrong event name */}
      <button onclick={() => {}} />
      {/* @ts-expect-error A list can't be passed when only one can be selected */}
      <select value={["a"]} />
      {/* @ts-expect-error Pass a list when several can be selected */}
      <select multiple value="a" />
      {/* @ts-expect-error Wrong SVG attribute name */}
      <svg strokeWidth={1} />
      {/* @ts-expect-error Conditions must be booleans */}
      <p class={{ on: double }} />
      {/* @ts-expect-error ask was forgotten */}
      <p class={["a", double]} />
      {/* @ts-expect-error Wrong element type */}
      <p ref={(element) => element.select()} />
      {/* @ts-expect-error Clean up by returning a function */}
      <p ref={async () => {}} />
      <input ref={(element) => element.select()} />
      <input onKeydown={(e) => e.currentTarget.value + e.key} tabindex={0} readonly for="a" />
    </div>
  ));
  const flow = scenario<{ idle: {}; busy: {} }>("flow", Root, "idle", {
    idle: () => [],
    busy: () => [],
  });
  view(({ ask }) => (
    <div>
      {/* @ts-expect-error The step busy is missing */}
      <Switch on={ask(flow)}>{{ idle: null }}</Switch>
      {/* @ts-expect-error The name of a step that doesn't exist */}
      <Switch on={ask(flow)}>{{ idle: null, busy: "idol" }}</Switch>
      <Switch on={ask(page)}>{{ list: null, edit: () => <p />, confirm: "edit" }}</Switch>
      {/* @ts-expect-error The value confirm is missing */}
      <Switch on={ask(page)}>{{ list: null, edit: null }}</Switch>
      {/* @ts-expect-error The name of a value that doesn't exist */}
      <Switch on={ask(page)}>{{ list: null, edit: null, confirm: "exit" }}</Switch>
      <Switch on={ask(Data).text}>{{ any: () => <p />, other: null }}</Switch>
    </div>
  ));
  const Button = view<AttributesOf<"button"> & { children: Children }>((_, { children, ...rest }) => (
    <button {...rest}>{children}</button>
  ));
  const Wrong = view<AttributesOf<"input">>((_, rest) => (
    // @ts-expect-error Attributes of input can't be passed to button
    <button {...rest} />
  ));
  view(({ ask }) => (
    <>
      <Button disabled={() => ask(Data).on} onClick={(e) => e.currentTarget.form}>
        x
      </Button>
      {/* @ts-expect-error Wrong attribute name */}
      <Button disabeld>x</Button>
      {/* @ts-expect-error Wrong type of value */}
      <Button disabled={() => "yes"}>x</Button>
      {/* @ts-expect-error Attributes written directly don't take functions */}
      <button disabled={() => ask(Data).on} />
      <Wrong />
    </>
  ));
  const Box = view<{ children: Children }>((_, { children }) => <div>{children}</div>);
  const Plain = view<{ a: number }>((_, { a }) => <p>{a}</p>);
  view(() => (
    <>
      {/* @ts-expect-error Children are required */}
      <Box />
      {/* @ts-expect-error Doesn't take children */}
      <Plain a={1}>x</Plain>
      {/* @ts-expect-error The function wasn't called */}
      <Box>{() => "x"}</Box>
    </>
  ));
  const other = scenario<{ idle: {}; at: { n: number } }>("other", Root, "idle", {
    idle: () => [],
    at: () => [],
  });
  view(({ ask }) => (
    <div>
      {/* @ts-expect-error idle doesn't have the n that at's display reads */}
      <Switch on={ask(other)}>{{ idle: "at", at: (data) => <p>{data().n}</p> }}</Switch>
    </div>
  ));
};
