import type { Children, Received, Rendered } from "./dom.ts";
import type { Binding } from "./define/bind.ts";
import type { Secret } from "./secret.ts";

// Types only. The compiler transforms JSX, so this isn't used at runtime.

/**
 * The names of the properties that aren't readonly. TypeScript can't ask for that directly, but it treats two
 * generic functions as the same only if their conditions are identical, down to readonly.
 */
type Writable<T> = {
  [K in keyof T]-?: (<X>() => X extends { [Q in K]: T[K] } ? 1 : 2) extends <X>() => X extends {
    -readonly [Q in K]: T[K];
  }
    ? 1
    : 2
    ? K
    : never;
}[keyof T];

/** Properties whose attribute has another name, or that aren't attributes. */
type NotAttributes =
  | "className"
  | "htmlFor"
  | "innerHTML"
  | "outerHTML"
  | "innerText"
  | "outerText"
  | "textContent"
  | "nodeValue"
  | "scrollTop"
  | "scrollLeft"
  | `aria${string}`
  | `on${string}`;

/** String attributes also accept numbers. */
type Primitive<T> = Extract<T, string | number | boolean> | (T extends string ? number : never);

/** Attributes that bind can connect. */
type Bound<E, K> = K extends "value"
  ? E extends HTMLInputElement | HTMLTextAreaElement
    ? Binding<string>
    : never
  : K extends "checked"
    ? E extends HTMLInputElement
      ? Binding<boolean>
      : never
    : K extends "open"
      ? E extends HTMLDetailsElement
        ? Binding<boolean>
        : never
      : never;

/** Attributes derived from the DOM types. Names are written in lowercase, as in HTML. */
type Attributes<E> = {
  [
    K in Exclude<Writable<E>, NotAttributes> as K extends string
      ? [Primitive<E[K]>] extends [never]
        ? never
        : Lowercase<K>
      : never
  ]?:
    | Primitive<E[K]>
    | (K extends "value" ? (E extends HTMLInputElement ? Secret<string> : never) : never)
    | Bound<E, K>
    | null
    | undefined;
};

type Events<E> = {
  [K in keyof HTMLElementEventMap as `on${Capitalize<K>}`]?: (
    event: HTMLElementEventMap[K] & { readonly currentTarget: E },
  ) => void;
};

/**
 * What `class` accepts. `{ name: condition }` adds only the names whose condition holds; lists are joined in order.
 * The `class` a component receives may be `() => value`, so it can be put into a list as is.
 */
export type Classes =
  | string
  | false
  | null
  | undefined
  | readonly Classes[]
  | { readonly [name: string]: boolean | null | undefined }
  | (() => Classes);

/** What the function passed to `ref` receives second. */
export interface RefTools {
  /** Calls `apply` each time the result of `compute` changes, including the first time. Stops when the element is removed. */
  readonly watch: <T>(compute: () => T, apply: (value: T) => void) => void;
}

interface Referable<E> {
  /**
   * Called when the element appears. Use it for libraries that work on the DOM directly, for example.
   * The function it returns is called just before the element is removed.
   */
  ref?: ((element: E, tools: RefTools) => void | (() => void)) | undefined;
}

/** Also accepts changing values in the form `() => value`. */
type Live<P> = {
  [K in keyof P]: K extends `on${string}` | "ref" | "children" | "autofocus" | "modal" | "multiple"
    ? P[K]
    : P[K] | (() => P[K]);
};

/** Attributes written directly on the element, or a spread of the props a component received. */
type Spreadable<P> = P | (Live<P> & Received);

type WithoutChildren<P> = P extends unknown ? Omit<P, "children"> : never;

/**
 * Attributes that a component receives and passes to an element with `{...rest}`.
 * Used like `view<AttributesOf<"button"> & { children: Children }>(...)`.
 */
export type AttributesOf<K extends keyof PlainElements> = Live<WithoutChildren<PlainElements[K]>>;

/** With multiple, pass the list of selected values. */
type SelectValue =
  | { multiple?: false | null | undefined; value?: string | number | Binding<string> | null | undefined }
  | { multiple: true; value?: readonly (string | number)[] | undefined };

type OwnAttributes<E> = E extends HTMLSelectElement
  ? Omit<Attributes<E>, "value" | "multiple" | "length" | "selectedindex"> & SelectValue
  : Attributes<E>;

type Props<E> = OwnAttributes<E> &
  Events<E> &
  Referable<E> & {
    class?: Classes;
    for?: string | null | undefined;
    style?: string | null | undefined;
    role?: string | null | undefined;
    /** Focuses the element each time it appears. Must be written as a fixed value. */
    autofocus?: boolean | null | undefined;
    children?: Children;
  } & (E extends HTMLDialogElement
    ? {
        /** Opens as a dialog that blocks everything else while it is present. Handle the Esc key with `onCancel`. */
        modal?: true;
      }
    : {}) & { [K in `aria-${string}` | `data-${string}`]?: string | number | boolean | null | undefined };

/** SVG attributes. They can't be derived from the DOM types, so they are listed. Upper and lower case follow the SVG specification. */
type SvgAttribute =
  // Common
  | "id"
  | "lang"
  | "role"
  | "style"
  | "tabindex"
  | "transform"
  | "xmlns"
  // Appearance
  | "alignment-baseline"
  | "baseline-shift"
  | "clip-path"
  | "clip-rule"
  | "color"
  | "color-interpolation"
  | "color-interpolation-filters"
  | "cursor"
  | "direction"
  | "display"
  | "dominant-baseline"
  | "fill"
  | "fill-opacity"
  | "fill-rule"
  | "filter"
  | "flood-color"
  | "flood-opacity"
  | "font-family"
  | "font-size"
  | "font-size-adjust"
  | "font-stretch"
  | "font-style"
  | "font-variant"
  | "font-weight"
  | "image-rendering"
  | "letter-spacing"
  | "lighting-color"
  | "marker-end"
  | "marker-mid"
  | "marker-start"
  | "mask"
  | "opacity"
  | "overflow"
  | "paint-order"
  | "pointer-events"
  | "shape-rendering"
  | "stop-color"
  | "stop-opacity"
  | "stroke"
  | "stroke-dasharray"
  | "stroke-dashoffset"
  | "stroke-linecap"
  | "stroke-linejoin"
  | "stroke-miterlimit"
  | "stroke-opacity"
  | "stroke-width"
  | "text-anchor"
  | "text-decoration"
  | "text-rendering"
  | "transform-origin"
  | "unicode-bidi"
  | "vector-effect"
  | "visibility"
  | "word-spacing"
  | "writing-mode"
  // Shapes and placement
  | "cx"
  | "cy"
  | "d"
  | "dx"
  | "dy"
  | "fr"
  | "fx"
  | "fy"
  | "height"
  | "href"
  | "lengthAdjust"
  | "method"
  | "offset"
  | "pathLength"
  | "points"
  | "preserveAspectRatio"
  | "r"
  | "rotate"
  | "rx"
  | "ry"
  | "side"
  | "spacing"
  | "startOffset"
  | "target"
  | "textLength"
  | "viewBox"
  | "width"
  | "x"
  | "x1"
  | "x2"
  | "y"
  | "y1"
  | "y2"
  // Definitions
  | "clipPathUnits"
  | "gradientTransform"
  | "gradientUnits"
  | "markerHeight"
  | "markerUnits"
  | "markerWidth"
  | "maskContentUnits"
  | "maskUnits"
  | "orient"
  | "patternContentUnits"
  | "patternTransform"
  | "patternUnits"
  | "refX"
  | "refY"
  | "spreadMethod"
  // Filters
  | "amplitude"
  | "azimuth"
  | "baseFrequency"
  | "bias"
  | "diffuseConstant"
  | "divisor"
  | "edgeMode"
  | "elevation"
  | "exponent"
  | "filterUnits"
  | "in"
  | "in2"
  | "intercept"
  | "k1"
  | "k2"
  | "k3"
  | "k4"
  | "kernelMatrix"
  | "limitingConeAngle"
  | "mode"
  | "numOctaves"
  | "operator"
  | "order"
  | "pointsAtX"
  | "pointsAtY"
  | "pointsAtZ"
  | "preserveAlpha"
  | "primitiveUnits"
  | "radius"
  | "result"
  | "scale"
  | "seed"
  | "slope"
  | "specularConstant"
  | "specularExponent"
  | "stdDeviation"
  | "stitchTiles"
  | "surfaceScale"
  | "tableValues"
  | "targetX"
  | "targetY"
  | "type"
  | "values"
  | "xChannelSelector"
  | "yChannelSelector"
  | "z"
  // Animation
  | "accumulate"
  | "additive"
  | "attributeName"
  | "begin"
  | "by"
  | "calcMode"
  | "dur"
  | "end"
  | "from"
  | "keyPoints"
  | "keySplines"
  | "keyTimes"
  | "max"
  | "min"
  | "path"
  | "repeatCount"
  | "repeatDur"
  | "restart"
  | "to";

type SvgProps<E> = Events<E> &
  Referable<E> & {
    [K in SvgAttribute | `data-${string}`]?: string | number | null | undefined;
  } & { [K in `aria-${string}`]?: string | number | boolean | null | undefined } & {
    class?: Classes;
    children?: Children;
  };

/** Elements that exist only in SVG. Those in both, such as a, are type-checked as HTML elements. */
type SvgTag = Exclude<keyof SVGElementTagNameMap, keyof HTMLElementTagNameMap>;

type PlainElements = {
  [K in keyof HTMLElementTagNameMap]: Props<HTMLElementTagNameMap[K]>;
} & {
  [K in SvgTag]: SvgProps<SVGElementTagNameMap[K]>;
};

export declare namespace JSX {
  type Element = Rendered;
  type ElementType = keyof IntrinsicElements | ((props: any) => Rendered);
  type IntrinsicElements = {
    [K in keyof PlainElements]: Spreadable<PlainElements[K]>;
  };
  interface ElementChildrenAttribute {
    children: {};
  }
}
