// Minimal ambient type declarations for standalone CI typechecking when @earendil-works/pi-roam is not installed.
// Every symbol and signature mirrors @earendil-works/pi-roam@1.10.0.

declare module "react" {
  export type ReactNode = string | number | boolean | null | undefined | ReactElement | readonly ReactNode[];
  export type ReactElement = { readonly type: unknown; readonly props: unknown; readonly key: string | null };
  export type ComponentType<P = Record<string, never>> = (props: P) => ReactNode;
  export type MouseEvent<T = Element> = {
    readonly currentTarget: T;
    readonly clientX: number;
    readonly clientY: number;
    preventDefault(): void;
  };
  export type ChangeEvent<T = Element> = {
    readonly currentTarget: T;
    readonly target: T;
  };
  export type RefObject<T> = { current: T };
  export function useState<S>(initialState: S | (() => S)): [S, (next: S | ((prev: S) => S)) => void];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useRef<T>(initialValue: T): RefObject<T>;
  export function useCallback<T extends (...args: never[]) => unknown>(callback: T, deps: readonly unknown[]): T;
}

declare module "*.module.css" {
  const classes: Readonly<Record<string, string>>;
  export default classes;
}

declare module "react/jsx-runtime" {
  import type { ReactElement, ReactNode } from "react";
  export const Fragment: unique symbol;
  export function jsx(type: unknown, props: unknown, key?: string): ReactElement;
  export function jsxs(type: unknown, props: unknown, key?: string): ReactElement;
  export namespace JSX {
    export type Element = ReactNode;
    export interface ElementChildrenAttribute {
      children: ReactNode;
    }
    export interface IntrinsicElements {
      [elemName: string]: Record<string, unknown>;
    }
  }
}

declare module "@earendil-works/pi-roam/v1" {
  export type JsonPrimitive = null | boolean | number | string;
  export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
  export type JsonObject = { [key: string]: JsonValue };

  declare const STATIC: unique symbol;
  declare const OPTIONAL: unique symbol;

  export type Schema<T = unknown> = { readonly [keyword: string]: unknown } & { readonly [STATIC]?: T };
  export type Optional<S extends Schema = Schema> = { readonly [OPTIONAL]?: S; readonly schema: S };
  export type Static<S> = S extends Schema<infer T> ? T : unknown;
  export type Properties = { readonly [name: string]: Schema | Optional };
  export type StaticObject<P extends Properties> = {
    -readonly [K in keyof P as P[K] extends Optional ? never : K]: Static<P[K]>;
  } & {
    -readonly [K in keyof P as P[K] extends Optional ? K : never]?: P[K] extends Optional<infer S> ? Static<S> : never;
  };

  export type Bounds = { readonly min?: number; readonly max?: number };
  export type Literal = string | number | boolean;

  export function str<T extends string = string>(options?: Bounds & { readonly pattern?: string; readonly default?: string }): Schema<T>;
  export function num<T extends number = number>(options?: Bounds & { readonly default?: number }): Schema<T>;
  export function int<T extends number = number>(options?: Bounds & { readonly default?: number }): Schema<T>;
  export function bool(options?: { readonly default?: boolean }): Schema<boolean>;
  export function nul(): Schema<null>;
  export function bytes(options?: Bounds): Schema<Uint8Array>;
  export function lit<const V extends Literal>(value: V): Schema<V>;
  export function oneOf<const V extends Literal[]>(...values: V): Schema<V[number]>;
  export function union<const S extends readonly Schema[]>(schemas: S): Schema<Static<S[number]>>;
  export function obj<const P extends Properties>(properties: P): Schema<StaticObject<P>>;
  export function arr<T>(items: Schema<T>, options?: Bounds): Schema<T[]>;
  export function map<T>(value: Schema<T>): Schema<Record<string, T>>;
  export function opt<S extends Schema>(schema: S): Optional<S>;
  export function unknown(): Schema<unknown>;
  export function unsafe<T>(schema?: Schema): Schema<T>;
  export function described<S extends Schema>(schema: S, text: string): S;

  export type Method<A extends Schema = Schema, R extends Schema = Schema> = { readonly args: A; readonly result: R };
  export function method<A extends Schema, R extends Schema>(args: A, result: R): Method<A, R>;
  export function method<A extends Schema>(args: A): Method<A, Schema<null>>;

  export type WorkspaceId = string & { readonly __workspaceBrand?: true };
  export const WorkspaceId: Schema<WorkspaceId>;
  export type SessionId = WorkspaceId & { readonly __sessionBrand?: true };
  export const SessionId: Schema<SessionId>;
  export type PersonId = string & { readonly __personBrand?: true };
  export const PersonId: Schema<PersonId>;
  export type PluginName = string & { readonly __pluginBrand?: true };
  export type KindName = string & { readonly __kindBrand?: true };
  export type ThingId = string & { readonly __thingBrand?: true };
  export const ThingId: Schema<ThingId>;
  export type MessageData = { readonly [key: string]: unknown };

  export type PiRoamPrincipal =
    | { readonly kind: "worker"; readonly session: SessionId }
    | { readonly kind: "person"; readonly person: PersonId; readonly name: string }
    | { readonly kind: "server" };

  export type Caller =
    | { readonly kind: "person"; readonly person: PersonId }
    | { readonly kind: "agent"; readonly session: SessionId }
    | { readonly kind: "server" };

  export type Context = { readonly abortSignal: AbortSignal | undefined };
  export const BACKGROUND_CONTEXT: Context;
  export function reportError(what: string, error: unknown, context?: Context): void;

  export type NativeWatchable<T> = { readonly value: T };
  export type Watchable<T> = { readonly value: T };
  export type Writable<T> = NativeWatchable<T> & { set(value: T): void };

  export type Admission<A = unknown> =
    | { readonly kind: "allow"; readonly value: A }
    | { readonly kind: "deny"; readonly reason: string };
  export function allow<A>(value: A): Admission<A>;
  export function deny(reason: string, message?: MessageData): Admission<never>;
  export function constant<T>(value: T): Watchable<T>;
  export function forbidden(message: string): Error;
  export function invalid(kind: string, message: string): Error;
  export function untilAborted(ctx: Context): Promise<void>;
  export function withAbortSignal(signal: AbortSignal, context: Context): Context;

  export type LocalContract<M extends Record<string, Method> = Record<string, Method>> = {
    readonly name: string;
    readonly members: M;
  };

  export type TickDeclaration<M extends Record<string, Method> = Record<string, Method>> = {
    readonly gives: readonly (keyof M & string)[];
  };

  export type RemoteContract<
    P extends Record<string, Schema> = Record<string, Schema>,
    S extends Record<string, Schema> = Record<string, Schema>,
    M extends Record<string, Method> = Record<string, Method>,
    T extends Record<string, TickDeclaration<M>> = Record<string, TickDeclaration<M>>,
    A = unknown,
  > = {
    readonly name: string;
    readonly params: P;
    readonly state: S;
    readonly methods: M;
    readonly ticks?: T;
    readonly __admit?: A;
  };

  export type Contract = RemoteContract<
    Record<string, Schema>,
    Record<string, Schema>,
    Record<string, Method>,
    Record<string, TickDeclaration<Record<string, Method>>>,
    unknown
  >;

  export type ParamsOf<C> = C extends RemoteContract<infer P, Record<string, Schema>, Record<string, Method>, Record<string, TickDeclaration<Record<string, Method>>>, unknown>
    ? { readonly [K in keyof P]: Static<P[K]> }
    : Record<string, unknown>;

  export type RemoteHandle<C> = C extends RemoteContract<
    Record<string, Schema>,
    Record<string, Schema>,
    infer M,
    Record<string, TickDeclaration<Record<string, Method>>>,
    unknown
  >
    ? {
        readonly [K in keyof M]: M[K] extends Method<infer Args, infer Res>
          ? (args: Static<Args>, ctx: Ctx) => Promise<Static<Res>>
          : never;
      }
    : never;

  export type LocalHandle<C> = C extends LocalContract<infer M>
    ? {
        readonly [K in keyof M]: M[K] extends Method<infer Args, infer Res>
          ? (args: Static<Args>, ctx: Context) => Promise<Static<Res>>
          : never;
      }
    : never;

  export type Reference<C> = C extends LocalContract<infer M>
    ? LocalHandle<LocalContract<M>>
    : RemoteHandle<C>;

  export type Ctx<P = PiRoamPrincipal> = Context & {
    readonly principal?: P;
    get<C extends RemoteContract<Record<string, Schema>, Record<string, Schema>, Record<string, Method>, Record<string, TickDeclaration<Record<string, Method>>>, unknown>>(
      contract: C,
      params: ParamsOf<C>,
    ): Promise<RemoteHandle<C>>;
    get<C extends LocalContract<Record<string, Method>>>(contract: C, params: Record<string, never>): Promise<LocalHandle<C>>;
  };

  export type Registry<In = unknown, Out = In> = { readonly name: string; readonly __in?: In; readonly __out?: Out };
  export type TableItem<T> = { readonly plugin: string; readonly value: T };

  export type AdmitSelf = {
    get<C extends LocalContract<Record<string, Method>>>(contract: C, params: Record<string, unknown>): LocalHandle<C>;
    get<C extends RemoteContract<Record<string, Schema>, Record<string, Schema>, Record<string, Method>, Record<string, TickDeclaration<Record<string, Method>>>, unknown>>(
      contract: C,
      params: ParamsOf<C>,
    ): RemoteHandle<C>;
    derive<const W extends readonly Watchable<unknown>[], R>(
      sources: W,
      fn: (values: { [K in keyof W]: W[K] extends Watchable<infer V> ? V : never }) => R,
    ): Watchable<R>;
  };

  export type Admit<C extends Contract, P = PiRoamPrincipal> = (
    params: ParamsOf<C>,
    principal: P,
    self: AdmitSelf,
  ) => Watchable<Admission<unknown>>;

  export type Self<P = PiRoamPrincipal> = AdmitSelf & {
    writable<T>(initial: T): Writable<T>;
    contribute<In, Out>(registry: Registry<In, Out>, value: In): void;
    registry<In, Out>(registry: Registry<In, Out>): NativeWatchable<Out>;
    onLive(fn: (ctx: Ctx<P>) => Promise<void> | void): void;
  };

  export type ThingKind<N extends string = string, I = unknown> = {
    readonly name: N;
    readonly contract: Contract;
    readonly __input?: I;
  };
  export type IdOf<K> = K extends ThingKind ? ThingId : ThingId;
  export type AnyKind = ThingKind<string, unknown>;
  export type ThingValueAt<T> = {
    readonly value: Watchable<T>;
    update(fn: (current: T) => T, ctx: Ctx<PiRoamPrincipal>): Promise<null>;
  };
  export type ThingValue<K extends AnyKind, T extends JsonValue> = {
    readonly kind: K;
    readonly __value?: T;
    at(self: Self<PiRoamPrincipal>, thing: IdOf<K>): ThingValueAt<T>;
    start(thing: IdOf<K>, value: T, ctx: Ctx<PiRoamPrincipal>): Promise<null>;
  };
  export type ThingValueOptions<T extends JsonValue> = {
    readonly version: number;
    readonly schema: Schema<T>;
    readonly empty: T;
  };

  export function idOf<K extends AnyKind>(kind: K, held: { readonly thing: ThingId }): IdOf<K>;

  export type HostAddress = { readonly host: string };
  export function Server(): HostAddress;

  export type Messages<N extends string, C extends Record<string, string>> = {
    readonly namespace: N;
    readonly translations: unknown;
    message<K extends keyof C>(key: K): MessageData;
  };

  export type RemoteOptions = { readonly linger?: false };

  export type Plugin<P extends string> = {
    readonly name: PluginName;
    id<const S extends string>(short: S): `${P}.${S}`;
    thing<const S extends string, I = { readonly disabled: readonly string[] }>(
      short: S,
      declaration: unknown,
    ): ThingKind<`${P}.${S}`, I>;
    thingValue<K extends AnyKind, T extends JsonValue>(
      kind: K,
      short: string,
      options: ThingValueOptions<T>,
    ): ThingValue<K, T>;
    remote<
      const S extends string,
      const Pr extends Record<string, Schema>,
      const St extends Record<string, Schema>,
      const M extends Record<string, Method>,
      const Tk extends Record<string, TickDeclaration<M>> = Record<string, never>,
      A extends Schema = Schema,
    >(
      short: S,
      declaration: {
        readonly version: number;
        readonly params: Pr;
        readonly hostAddress: (params: Record<string, unknown>) => HostAddress;
        readonly admission?: A;
        readonly state: St;
        readonly methods: M;
        readonly ticks?: Tk;
      },
      options?: RemoteOptions,
    ): RemoteContract<Pr, St, M, Tk, Static<A>>;
    messages<const C extends Record<string, string>>(catalogs: { readonly [locale: string]: C }): Messages<P, C>;
  };

  export function plugin<const P extends string>(name: P): Plugin<P>;
  export function agentKind(name: string): string;
  export function agentTool(name: string, verb: string): string;

  export type FacetSelf = {
    contribute<In, Out>(registry: Registry<In, Out>, value: In): void;
    contribute(registry: unknown, value: unknown): void;
  };

  export type FacetHost<P = PiRoamPrincipal> = {
    serve<
      Pr extends Record<string, Schema>,
      St extends Record<string, Schema>,
      M extends Record<string, Method>,
      Tk extends Record<string, TickDeclaration<M>>,
      A,
    >(
      contract: RemoteContract<Pr, St, M, Tk, A>,
      factory: (
        params: { readonly [K in keyof Pr]: Static<Pr[K]> },
        principal: P,
        admitted: A,
        self: Self<P>,
      ) => {
        readonly [K in keyof St]: Watchable<Static<St[K]>> | (() => Watchable<Static<St[K]>>);
      } & {
        readonly [K in keyof M]: M[K] extends Method<infer Args, infer Res>
          ? (args: Static<Args>, ctx: Ctx<P>) => Promise<Static<Res>>
          : never;
      },
      options?: {
        readonly admit?: (
          params: { readonly [K in keyof Pr]: Static<Pr[K]> },
          principal: P,
          self: AdmitSelf,
        ) => Watchable<Admission<unknown>>;
        readonly untraced?: boolean;
      },
    ): void;
  };

  export function contribute(
    host: FacetHost<PiRoamPrincipal>,
    name: string,
    setup: (self: Self<PiRoamPrincipal>) => void,
  ): void;

  export type Facet = { readonly __facet?: true };
  export function defineFacet(setup: (host: FacetHost<PiRoamPrincipal>, self: FacetSelf) => void): Facet;
  export const Translations: unknown;
}

declare module "@earendil-works/pi-roam/v1/harness" {
  import type { ThingValueOptions } from "@earendil-works/pi-roam/v1";
  export const MANAGE: "manage";
  export function toolSwitches<const N extends string>(tools: readonly [N, ...N[]], seed: string): unknown;
  export function switchesValue(tools: readonly [string, ...string[]]): ThingValueOptions<string[]>;
}

declare module "@earendil-works/pi-roam/v1/server" {
  import type {
    AdmitSelf,
    AnyKind,
    Caller,
    Ctx,
    FacetHost,
    IdOf,
    KindName,
    PiRoamPrincipal,
    Registry,
    Self,
    ThingValue,
    Watchable,
    WorkspaceId,
  } from "@earendil-works/pi-roam/v1";

  export type HttpContribution = {
    readonly csp?: Readonly<Record<string, readonly string[]>>;
  };

  export const Http: Registry<HttpContribution, unknown>;

  export type AccessAnswer = {
    readonly kind: KindName;
    readonly version: number;
    readonly ticks: readonly string[];
    readonly depth: number;
    readonly name: string;
    readonly implements: KindName;
  };

  export function callerOfPrincipal(principal: PiRoamPrincipal): Caller;
  export function givesTo(
    self: Pick<AdmitSelf, "get">,
    workspace: WorkspaceId,
    caller: Caller,
  ): Watchable<Readonly<Record<string, AccessAnswer>>>;

  export function thingServer<K extends AnyKind>(
    host: FacetHost<PiRoamPrincipal>,
    kind: K,
    implementation: {
      readonly values?: readonly ThingValue<K, any>[];
      readonly implement: (args: {
        readonly thing: IdOf<K>;
        readonly workspace: WorkspaceId;
        readonly caller: Caller;
        readonly self: Self<PiRoamPrincipal>;
      }) => Record<string, unknown>;
      readonly making?: (
        args: { readonly thing: IdOf<K>; readonly input: { readonly disabled: readonly string[] } },
        ctx: Ctx<PiRoamPrincipal>,
      ) => Promise<void>;
      readonly deleted?: (thing: IdOf<K>, ctx: Ctx<PiRoamPrincipal>) => Promise<void>;
    },
  ): void;
}

declare module "@earendil-works/pi-roam/v1/server/secrets" {
  import type { Context, LocalContract, Method, Reference, Schema, ThingId } from "@earendil-works/pi-roam/v1";

  export const MAX_SECRET_VALUE_BYTES: number;

  export const Secrets: LocalContract<{
    readonly put: Method<Schema<{ readonly thing: ThingId; readonly value: Uint8Array }>, Schema<string>>;
    readonly get: Method<Schema<{ readonly thing: ThingId; readonly token: string }>, Schema<Uint8Array>>;
    readonly replace: Method<Schema<{ readonly thing: ThingId; readonly token: string; readonly value: Uint8Array }>, Schema<null>>;
    readonly remove: Method<Schema<{ readonly thing: ThingId; readonly token: string }>, Schema<null>>;
    readonly keepOnly: Method<Schema<{ readonly thing: ThingId; readonly tokens?: readonly string[] }>, Schema<null>>;
  }>;

  export function withSecret<T>(
    secrets: Reference<typeof Secrets>,
    request: { readonly thing: ThingId; readonly token: string },
    use: (value: Uint8Array) => Promise<T> | T,
    context: Context,
  ): Promise<T>;

  export function valueUnavailable(error: unknown): boolean;
}

declare module "@earendil-works/pi-roam/v1/server/shell-env" {
  import type { Ctx, NativeWatchable, PiRoamPrincipal, Registry, TableItem } from "@earendil-works/pi-roam/v1";

  export type ShellVariableFollower = {
    readonly follower: string;
    readonly names: NativeWatchable<readonly string[]>;
    changed(name: string, value: string | undefined, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
    notFollowed(names: readonly string[], ctx: Ctx<PiRoamPrincipal>): Promise<void>;
  };

  export const ShellVariableFollowers: Registry<
    readonly ShellVariableFollower[],
    ReadonlyMap<string, TableItem<ShellVariableFollower>>
  >;
}

declare module "@earendil-works/pi-roam/v1/worker" {
  import type { Context, Ctx, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
  export function chord<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>, context: Context): Promise<T>;
}

declare module "@earendil-works/pi-roam/v1/worker/harness" {
  import type { AnyKind, Context, FacetSelf, JsonValue, Registry, Schema, Static, ThingId } from "@earendil-works/pi-roam/v1";

  export type ToolOutputPart = { readonly type: "text"; readonly text: string };

  export type CodeModeReply<T> =
    | { readonly output?: readonly ToolOutputPart[]; readonly structuredOutput?: T; readonly isError: true }
    | { readonly output?: readonly ToolOutputPart[]; readonly structuredOutput: T; readonly isError?: false };

  export type CodeModeTool<P extends Schema = Schema, S extends Schema = Schema> = {
    readonly name: string;
    readonly description: string;
    readonly parameters: P;
    readonly structuredOutputSchema: S;
    readonly replay?: "safe";
    execute(args: Static<P>, api: unknown, context: Context): Promise<CodeModeReply<Static<S>>>;
  };

  export type HeldThing = { readonly thing: ThingId };
  export type Holding = {
    readonly things: ReadonlyMap<string, readonly HeldThing[]>;
  };

  export const HeldThings: Registry<Holding | undefined, Holding | undefined | null>;

  export function defineTool<P extends Schema, S extends Schema>(tool: CodeModeTool<P, S>): CodeModeTool<P, S>;
  export function answered<const T extends JsonValue>(
    value: T,
  ): { output: { type: "text"; text: string }[]; structuredOutput: T };

  export function switchedTools(self: FacetSelf, kind: AnyKind, tools: readonly CodeModeTool[]): void;
  export function switchesTools(
    self: FacetSelf,
    kind: AnyKind,
    options: {
      readonly description: string;
      readonly instructions?: string;
      readonly names: readonly string[];
      readonly seed: string;
    },
  ): void;
}

declare module "@earendil-works/pi-roam/v1/web" {
  import type {
    Context,
    Contract,
    Messages,
    Method,
    ParamsOf,
    Plugin,
    RemoteContract,
    Schema,
    Static,
    ThingId,
    TickDeclaration,
    WorkspaceId,
  } from "@earendil-works/pi-roam/v1";
  import type { ComponentType, ReactNode } from "react";

  export type RowData = Readonly<Record<`data-${string}`, string | undefined>>;

  export const AppsIcon: ComponentType;
  export const ArrowBackIcon: ComponentType;
  export const CheckIcon: ComponentType;
  export const CloudIcon: ComponentType;
  export const ComputerIcon: ComponentType;
  export const DeleteIcon: ComponentType;
  export const HomeIcon: ComponentType;
  export const OpenInNewIcon: ComponentType;
  export const RefreshIcon: ComponentType;
  export const StopCircleIcon: ComponentType;
  export const VisibilityIcon: ComponentType;
  export const NotAvailable: ComponentType;

  export type ViewRoute<V = unknown> = {
    readonly value: V;
  };

  export type SidePartToken<V> = {
    readonly part: string;
    readonly "~value"?: (value: V) => V;
  };

  export type WebPlugin<P extends string> = Plugin<P> & {
    sidePart<V>(short: string): SidePartToken<V>;
  };

  export function plugin<const P extends string>(name: P): WebPlugin<P>;

  export const CheckRow: ComponentType<{
    readonly label: ReactNode;
    readonly description?: ReactNode;
    readonly checked: boolean;
    readonly onChange?: (checked: boolean) => void;
    readonly disabled?: boolean;
    readonly data?: RowData;
  }>;

  export const RowHeading: ComponentType<{ readonly children: ReactNode }>;
  export const RowList: ComponentType<{ readonly children: ReactNode; readonly data?: RowData }>;
  export const RowNote: ComponentType<{ readonly children: ReactNode; readonly Icon?: ComponentType; readonly data?: RowData }>;
  export const ErrorLine: ComponentType<{ readonly text: string | undefined }>;

  export const ValueRow: ComponentType<{
    readonly label: ReactNode;
    readonly description?: ReactNode;
    readonly value?: ReactNode;
    readonly Icon?: ComponentType;
    readonly data?: RowData;
  }>;

  export const InputRow: ComponentType<{
    readonly label: ReactNode;
    readonly description?: ReactNode;
    readonly value: string;
    readonly onChange: (value: string) => void;
    readonly onSubmit?: () => void;
    readonly placeholder?: string;
    readonly secret?: boolean;
    readonly autoFocus?: boolean;
    readonly end?: ReactNode;
    readonly data?: RowData;
  }>;

  export const ActionRow: ComponentType<{
    readonly label: ReactNode;
    readonly Icon?: ComponentType;
    readonly danger?: boolean;
    readonly plain?: boolean;
    readonly disabled?: boolean;
    readonly onChoose: () => void;
    readonly data?: RowData;
  }>;

  export type ThingSettingsProps = {
    readonly workspace: WorkspaceId;
    readonly thing: ThingId;
    readonly readOnly: boolean;
  };

  export type Owned = Record<string, unknown>;

  export type TickMethods<M extends Record<string, Method>, Keys extends readonly string[]> = Owned & {
    readonly [K in Keys[number] & keyof M]: M[K] extends Method<infer Args, infer Res>
      ? (args: Static<Args>, ctx: Context) => Promise<Static<Res>>
      : never;
  };

  export type PlainMethods<M extends Record<string, Method>, Tk extends Record<string, TickDeclaration<M>>> = Owned & {
    readonly [K in Exclude<keyof M, Tk[keyof Tk]["gives"][number]>]: M[K] extends Method<infer Args, infer Res>
      ? (args: Static<Args>, ctx: Context) => Promise<Static<Res>>
      : never;
  };

  export type Held<C extends Contract, R extends readonly string[]> = C extends RemoteContract<
    Record<string, Schema>,
    infer St,
    infer M,
    infer Tk,
    unknown
  >
    ? Owned & {
        readonly data: { readonly [K in R[number] & keyof St]: Static<St[K]> };
        readonly plain: PlainMethods<M, Tk>;
        readonly can: {
          readonly [T in keyof Tk]?: Tk[T] extends TickDeclaration<M> ? TickMethods<M, Tk[T]["gives"]> : never;
        };
      }
    : never;

  export type Hold<C extends Contract, R extends readonly string[] = readonly []> =
    | { readonly kind: "loading" }
    | { readonly kind: "unavailable"; readonly why: string | undefined }
    | { readonly kind: "failed"; readonly error: string }
    | { readonly kind: "ready"; readonly held: Held<C, R> };

  export function useHeld<C extends Contract, const R extends readonly string[] = readonly []>(
    Type: C,
    params: ParamsOf<C> | undefined,
    read: R,
  ): Hold<C, R>;

  export type Result<T> =
    | { readonly kind: "done"; readonly value: T }
    | { readonly kind: "failed"; readonly error: string }
    | { readonly kind: "busy" };

  export type Action = {
    readonly pending: boolean;
    readonly error: string | undefined;
    run<T>(call: (context: Context) => T | Promise<T>): Promise<Result<T>>;
    overlap<T>(call: (context: Context) => T | Promise<T>): Promise<Exclude<Result<T>, { readonly kind: "busy" }>>;
  };

  export function useAction(of?: Owned): Action;

  export function useMessages<N extends string, C extends Record<string, string>>(
    catalog: Messages<N, C>,
  ): { readonly t: <K extends keyof C>(key: K) => string };
}

declare module "@earendil-works/pi-roam/v1/web/harness" {
  import type { AnyKind, FacetSelf, MessageData } from "@earendil-works/pi-roam/v1";
  import type { CheckRow, ThingSettingsProps } from "@earendil-works/pi-roam/v1/web";
  import type { ComponentType } from "react";

  export type SwitchLabel = {
    readonly label: MessageData;
    readonly line?: MessageData;
    readonly heading?: MessageData;
  };

  export function switchesPage<N extends string>(
    self: FacetSelf,
    kind: AnyKind,
    page: {
      readonly makeRow?: typeof CheckRow;
      readonly title: MessageData;
      readonly icon: ComponentType;
      readonly switches: readonly N[];
      readonly note: MessageData;
      readonly hiddenLine: MessageData;
      readonly labels: Readonly<Record<N, SwitchLabel>>;
      readonly more?: ComponentType<ThingSettingsProps>;
    },
  ): void;
}

declare module "@earendil-works/pi-roam/v1/web/transcript" {
  import type { MessageData, Registry, SessionId } from "@earendil-works/pi-roam/v1";
  import type { SidePartToken, ViewRoute } from "@earendil-works/pi-roam/v1/web";
  import type { ComponentType } from "react";

  export type SidePartProps<V> = {
    readonly session: SessionId;
    readonly conversation: string;
    readonly route: ViewRoute<V>;
  };

  export type SidePlacement = "beside" | "below" | "grouped";
  export type SideOpens = "menu" | "open";
  export type SideTabs = "one" | "each";

  export type SessionPart = {
    readonly slot: "side";
    readonly part: string;
    readonly title: MessageData;
    readonly icon: ComponentType;
    readonly opens: SideOpens;
    readonly placement: SidePlacement;
    readonly tabs: SideTabs;
    readonly keepMounted: boolean;
  };

  export const SessionParts: Registry<readonly SessionPart[], readonly SessionPart[]>;

  export function sidePart(entry: {
    readonly token: SidePartToken<undefined>;
    readonly title: MessageData;
    readonly icon: ComponentType;
    readonly component: ComponentType<SidePartProps<undefined>>;
    readonly placement?: SidePlacement;
    readonly opens?: SideOpens;
    readonly tabs?: SideTabs;
    readonly keepMounted?: boolean;
    readonly route?: undefined;
  }): SessionPart;
}
