/**
 * byok's React parts. Entry `@addaix/byok/react`.
 *
 * - `KeyField`: one service's key. Typed into an uncontrolled password field and read once, on
 *   Save (or Enter), through a ref: never in a `value` attribute, the page's HTML, React state or a
 *   draft, and browsers and password managers are asked not to offer to save it. Once saved it is
 *   shown masked, with Replace and Forget. The field is emptied whenever the service changes, so a
 *   key typed for one service is never saved as another's.
 * - `OtherKeys`: every other key stored, each with its own Forget.
 * - `FuelField`: what pays for the AI, when the app offers more than the key: Automatic, each
 *   source with whether it answers now, and the person's own key.
 * - `ByokPanel`: byok's own settings panel over its own store (the "own" wiring): service, model
 *   with its price, the key, other keys, and Undo for a while after Forget.
 *
 * The parts are driven by props, so a host with its own settings state uses `KeyField` and
 * `OtherKeys` as they are and keeps its own store. `Button` is a slot: pass the app's button to
 * keep its press feedback; the default shows a pending state and ignores repeat presses.
 */
import * as React from 'react';
import { modelChoice, serviceInfo, servicesOf } from '../catalog';
import { priceLine } from '../estimate';
import { AUTO_FUEL, fuelState, KEY_FUEL, type FuelSource, type FuelStatus } from '../fuel';
import { resolveMessages, say, type MessagesInput } from '../messages';
import { createByokStore, IN_THIS_BROWSER, type ByokStore, type ByokView } from '../store';
import type { Catalog, SecretRef, ServiceId, ServiceInfo } from '../types';

export interface ByokButtonProps {
  onPress: () => unknown;
  children: React.ReactNode;
  variant: 'primary' | 'secondary' | 'link' | 'danger';
  /** The spoken name, when the visible one needs context ("Forget this Anthropic key"). */
  label?: string;
}

/**
 * The default button (tw-frontend-ux, press and touch): pressed from `pointerdown`, acts on `click`,
 * and while what it started runs it is pending (`aria-busy`, `aria-disabled`, not `disabled`, which
 * would drop focus) and ignores repeat presses. `@zodal/ui`'s `usePress` replaces this once a
 * version that has it is on npm.
 */
export function DefaultButton({ onPress, children, variant, label }: ByokButtonProps) {
  const [pending, setPending] = React.useState(false);
  const [pressed, setPressed] = React.useState(false);
  const inFlight = React.useRef(false); // the guard, set in the same event (state lags a frame)
  const release = () => setPressed(false);
  return (
    <button
      type="button"
      className={`byok-button byok-${variant}`}
      aria-label={label}
      aria-busy={pending || undefined}
      aria-disabled={pending || undefined}
      data-pressed={pressed ? '' : undefined}
      data-pending={pending ? '' : undefined}
      onPointerDown={(e) => e.button === 0 && setPressed(true)}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={release}
      onClick={async () => {
        if (inFlight.current) return;
        const result = onPress();
        if (!(result instanceof Promise)) return;
        inFlight.current = true;
        setPending(true);
        try {
          await result;
        } catch {
          // the caller reports its own failure; the button only stops being pending
        } finally {
          inFlight.current = false;
          setPending(false);
        }
      }}
    >
      {children}
    </button>
  );
}

/** The article before a service's name in English: "an Anthropic key", "a Google key". */
const an = (name: string) => (/^[aeiou]/i.test(name) ? 'key.article_an' : 'key.article_a');

export interface KeyFieldProps {
  service: ServiceInfo;
  /** Whether a key is stored (masked); null while unknown. */
  keyRef: SecretRef | null;
  /** Store the typed key. Resolve to false, or throw, when it was not stored: the field keeps the text. */
  onSave: (key: string) => Promise<unknown>;
  onForget: () => unknown;
  /** The field's label (default "Your <service> key"). */
  label?: string;
  /** The host's words, over the English (`DEFAULT_MESSAGES`): the labels, buttons and sentences. */
  messages?: MessagesInput;
  /** The input's id (default "byok-key"). */
  id?: string;
  /**
   * Where the key is kept, as the person should be told it (a store's `where`). Left out, the field
   * says only where the key is sent.
   */
  where?: string;
  /**
   * What goes with the key and when, as the sentence's end: "Sent only to Anthropic, <sentWhen>."
   * Default "when you use it"; say more when more is sent ("with the transcripts, when you search").
   */
  sentWhen?: string;
  Button?: React.ComponentType<ByokButtonProps>;
}

export function KeyField({ service, keyRef, onSave, onForget, label, messages, id = 'byok-key', where, sentWhen, Button = DefaultButton }: KeyFieldProps) {
  const words = resolveMessages(messages);
  const name = service.name;
  const input = React.useRef<HTMLInputElement>(null);
  const masked = React.useRef<HTMLSpanElement>(null);
  const busy = React.useRef(false); // one guard for Save and Enter
  const focusNext = React.useRef<'input' | 'masked' | null>(null);
  const [replacing, setReplacing] = React.useState(false);
  const [empty, setEmpty] = React.useState(true); // only whether something is typed, never what
  const [problem, setProblem] = React.useState('');
  React.useEffect(() => {
    // Another service: whatever was typed belonged to the previous one.
    if (input.current) input.current.value = '';
    setEmpty(true);
    setReplacing(false);
    setProblem('');
  }, [service.id]);
  const editing = !keyRef?.isSet || replacing;
  React.useEffect(() => {
    const target = focusNext.current === 'input' ? input.current : focusNext.current === 'masked' ? masked.current : null;
    focusNext.current = null;
    target?.focus();
  });

  const save = async () => {
    if (busy.current) return;
    const typed = input.current?.value ?? '';
    if (!typed.trim()) {
      setProblem(words['key.paste_first']);
      input.current?.focus();
      return;
    }
    busy.current = true;
    setProblem('');
    try {
      if ((await onSave(typed)) === false) return;
      if (input.current) input.current.value = '';
      setEmpty(true);
      setReplacing(false);
      focusNext.current = 'masked';
    } catch {
      setProblem(words['key.save_failed']);
    } finally {
      busy.current = false;
    }
  };
  const sentTo = say(words, 'key.sent_to', { name, when: sentWhen ?? words['key.sent_when'] });
  // the own store's English `where` is in the host's words here too (a host wiring KeyField itself)
  const shownWhere = where === IN_THIS_BROWSER ? words['store.in_this_browser'] : where;
  const whereLine = (
    <p className="byok-help">
      {shownWhere ? say(words, 'key.where_sent', { where: shownWhere, sent: sentTo }) : sentTo}
    </p>
  );
  const alert = problem ? (
    <p role="alert" className="byok-error">
      {problem}
    </p>
  ) : null;
  return (
    <div className="byok-field byok-key-field">
      <label htmlFor={id}>{label ?? say(words, 'key.label', { name })}</label>
      {editing ? (
        <>
          <div className="byok-row">
            {/* Uncontrolled: the typed key is read once through the ref, never kept in a value attribute or state. */}
            <input
              id={id}
              ref={input}
              className="byok-input"
              type="password"
              name={`byok-${service.id}-key`}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              data-1p-ignore=""
              data-lpignore="true"
              data-form-type="other"
              placeholder={service.keyPlaceholder}
              onInput={(e) => {
                setEmpty(!(e.target as HTMLInputElement).value.trim());
                setProblem('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void save();
              }}
            />
            <Button variant={empty ? 'secondary' : 'primary'} onPress={save}>
              {words['key.save']}
            </Button>
            {replacing && (
              <Button
                variant="link"
                onPress={() => {
                  setReplacing(false);
                  focusNext.current = 'masked';
                }}
              >
                {words['key.keep']}
              </Button>
            )}
          </div>
          {alert}
          {whereLine}
          <p className="byok-help">
            <a href={service.keyUrl} target="_blank" rel="noopener noreferrer">
              {say(words, 'key.get', { article: service.article ?? words[an(name)], name })}
            </a>
          </p>
        </>
      ) : (
        <>
          <div className="byok-row">
            <span className="byok-masked" id={id} ref={masked} tabIndex={-1}>
              {words['key.masked']}
            </span>
            <Button
              variant="secondary"
              onPress={() => {
                setReplacing(true);
                focusNext.current = 'input';
              }}
            >
              {words['key.replace']}
            </Button>
            <Button
              variant="danger"
              label={say(words, 'key.forget_label', { name })}
              onPress={() => {
                focusNext.current = 'input';
                return onForget();
              }}
            >
              {words['key.forget']}
            </Button>
          </div>
          {whereLine}
        </>
      )}
    </div>
  );
}

export interface OtherKeysProps {
  /** Every service that may hold a key. */
  services: readonly ServiceInfo[];
  keys: Partial<Record<ServiceId, SecretRef>> | null;
  /** The service chosen now (its key is in the `KeyField`, not here). */
  chosen: ServiceId;
  onForget: (service: ServiceId) => unknown;
  /** The host's words, over the English (`DEFAULT_MESSAGES`). */
  messages?: MessagesInput;
  Button?: React.ComponentType<ByokButtonProps>;
}

/** Keys of the services not chosen now, still stored: each with its own Forget. */
export function OtherKeys({ services, keys, chosen, onForget, messages, Button = DefaultButton }: OtherKeysProps) {
  const words = resolveMessages(messages);
  const others = services.filter((s) => s.id !== chosen && keys?.[s.id]?.isSet);
  if (!others.length) return null;
  return (
    <div className="byok-field">
      <span className="byok-label">{words['other.title']}</span>
      {others.map((s) => (
        <div key={s.id} className="byok-row">
          <span>
            {say(words, 'other.item', { name: s.name })} <span className="byok-masked">{words['key.masked']}</span>
          </span>
          <Button variant="danger" onPress={() => onForget(s.id)} label={say(words, 'key.forget_label', { name: s.name })}>
            {words['key.forget']}
          </Button>
        </div>
      ))}
    </div>
  );
}

/** How long Undo is offered after a key is forgotten, in milliseconds. */
export const UNDO_MS = 15_000;

export interface FuelFieldProps {
  /** The app's fuel sources (a store's `fuel`). */
  sources: readonly FuelSource[];
  /** The `fuel.source` setting: 'auto', 'key' or a source's id. */
  value: string;
  onChange: (value: string) => void | Promise<void>;
  messages?: MessagesInput;
  Button?: React.ComponentType<ByokButtonProps>;
}

/**
 * What pays for the AI: Automatic, each source with whether it answers now (asked when shown, and
 * again on "Check again"), and the person's own key. A radio group in a fieldset.
 */
export function FuelField({ sources, value, onChange, messages, Button = DefaultButton }: FuelFieldProps) {
  const words = resolveMessages(messages);
  const name = `byok-fuel-${React.useId()}`; // two panels on a page are two groups
  const [statuses, setStatuses] = React.useState<Record<string, FuelStatus>>({});
  // Keyed on the ids, so a host's inline array does not ask again on every render.
  const ids = sources.map((s) => s.id).join('\n');
  const current = React.useRef(sources);
  current.current = sources;
  const asked = React.useRef(0); // only the latest check may show its answers
  const check = React.useCallback(
    async (fresh: boolean) => {
      const mine = ++asked.current;
      const entries = await Promise.all(
        current.current.map(async (s): Promise<[string, FuelStatus]> => {
          try {
            return [s.id, await s.probe({ fresh })];
          } catch {
            return [s.id, { ready: false, label: s.id, code: 'no_source' }];
          }
        }),
      );
      if (mine === asked.current) setStatuses(Object.fromEntries(entries));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ids],
  );
  React.useEffect(() => {
    void check(false);
    return () => void (asked.current += 1); // answers after unmount are dropped
  }, [check]);
  const option = (id: string, label: string, state?: string) => (
    <label key={id} className="byok-choice">
      <input type="radio" name={name} value={id} checked={value === id} onChange={() => void onChange(id)} />
      <span>{label}</span>
      {state !== undefined && <span className="byok-help"> {state}</span>}
    </label>
  );
  return (
    <fieldset className="byok-field byok-fuel">
      <legend>{words['fuel.title']}</legend>
      <p className="byok-help">{words['fuel.help']}</p>
      {option(AUTO_FUEL, words['fuel.auto'])}
      {sources.map((s) => {
        const status = statuses[s.id];
        return option(s.id, status?.label ?? s.id, status ? fuelState(status, { messages }) : words['fuel.checking']);
      })}
      {option(KEY_FUEL, words['fuel.key'])}
      <div className="byok-row">
        <Button variant="secondary" onPress={() => check(true)}>
          {words['fuel.check']}
        </Button>
      </div>
    </fieldset>
  );
}

export interface ByokPanelProps {
  /** Where the settings live (default: byok's own store in this browser, made once). */
  store?: ByokStore;
  /** The services offered, when no `store` is passed (a store brings its own). */
  catalog?: Catalog;
  Button?: React.ComponentType<ByokButtonProps>;
  /** How long Undo is offered after Forget (default `UNDO_MS`). */
  undoMs?: number;
  /** The host's words, over the English (`DEFAULT_MESSAGES`): every label, button and sentence of the panel. */
  messages?: MessagesInput;
  /**
   * The host sends pictures to the model: each model the catalog says cannot read them is marked
   * so in the model list ("cannot read images"), so the person picks one that can.
   */
  needsVision?: boolean;
}

type Loaded = { status: 'loading' } | { status: 'error' } | { status: 'ready'; view: ByokView };

/** byok's own settings panel: what pays (when the store offers AI fuel), which service, which model, and the keys. */
export function ByokPanel({ store, catalog, Button = DefaultButton, undoMs = UNDO_MS, messages, needsVision = false }: ByokPanelProps) {
  const words = resolveMessages(messages);
  // Keyed on the catalog's contents, so an inline catalog literal does not make a new store (and a
  // reload) on every render, while a changed catalog does. A passed `store` must stay the same object.
  const catalogKey = catalog ? JSON.stringify(catalog) : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fallback = React.useMemo(() => (store ? null : createByokStore(catalog ? { catalog } : {})), [store, catalogKey]);
  const own = store ?? fallback!;
  const [loaded, setLoaded] = React.useState<Loaded>({ status: 'loading' });
  const [note, setNote] = React.useState('');
  const [problem, setProblem] = React.useState('');
  // Undo after Forget: which service, in state; the key itself only in a ref, let go when Undo ends.
  const [undo, setUndo] = React.useState<{ service: ServiceId; name: string } | null>(null);
  const held = React.useRef<string>('');
  const endUndo = React.useCallback(() => {
    held.current = '';
    setUndo(null);
  }, []);

  const reload = React.useCallback(async () => {
    try {
      setLoaded({ status: 'ready', view: await own.load() });
    } catch {
      setLoaded({ status: 'error' });
    }
  }, [own]);
  React.useEffect(() => void reload(), [reload]);
  React.useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(endUndo, undoMs);
    return () => clearTimeout(timer);
  }, [undo, undoMs, endUndo]);
  React.useEffect(() => () => void (held.current = ''), []);

  if (loaded.status === 'loading') return <p className="byok-help" aria-busy="true">{words['panel.loading']}</p>;
  if (loaded.status === 'error') {
    return (
      <div className="byok-panel">
        <p role="alert" className="byok-error">
          {words['panel.load_failed']}
        </p>
        <Button variant="secondary" onPress={reload}>
          {words['panel.try_again']}
        </Button>
      </div>
    );
  }
  const { values, keys } = loaded.view;
  const cat = own.catalog;
  const services = servicesOf(cat).map((id) => serviceInfo(id, cat));
  const chosen = serviceInfo(values['text.service'], cat);
  const model = modelChoice(chosen.id, values['text.model'], cat);

  /** Run a change: shown at once, then saved; on failure the page goes back and says so. */
  const change = async (shown: Partial<ByokView['values']>, act: () => Promise<unknown>, failure: string) => {
    setProblem('');
    setLoaded({ status: 'ready', view: { keys, values: { ...values, ...shown } } });
    try {
      await act();
    } catch {
      setProblem(failure);
    }
    await reload();
  };
  const forget = async (service: ServiceId) => {
    const name = serviceInfo(service, cat).name;
    try {
      held.current = await own.revealKey(service); // kept only while Undo is offered
      await own.forgetKey(service);
      setNote(say(words, 'panel.forgot', { name }));
      setUndo({ service, name });
    } catch {
      held.current = '';
      setProblem(say(words, 'panel.forget_failed', { name }));
    }
    await reload();
  };
  const modelValue = model.id === chosen.models[0]!.id ? '' : model.id;
  const modelHelp = [model.note && `${model.note.replace(/\.$/, '')}.`, priceLine(model, messages)].filter(Boolean).join(' ');

  return (
    <div className="byok-panel">
      {own.fuel && own.fuel.length > 0 && (
        <FuelField
          sources={own.fuel}
          value={values['fuel.source'] ?? AUTO_FUEL}
          messages={messages}
          Button={Button}
          onChange={(next) => change({ 'fuel.source': next }, () => own.save({ 'fuel.source': next }), words['fuel.save_failed'])}
        />
      )}
      <div className="byok-field">
        <label htmlFor="byok-service">{words['panel.service']}</label>
        <select
          id="byok-service"
          className="byok-select"
          value={chosen.id}
          onChange={(e) => {
            const service = e.target.value as ServiceId;
            endUndo();
            setNote('');
            void change({ 'text.service': service, 'text.model': '' }, () => own.save({ 'text.service': service, 'text.model': '' }), words['panel.service_save_failed']);
          }}
        >
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <div className="byok-field">
        <label htmlFor="byok-model">{words['panel.model']}</label>
        <select
          id="byok-model"
          className="byok-select"
          value={modelValue}
          onChange={(e) => {
            const next = e.target.value;
            void change({ 'text.model': next }, () => own.save({ 'text.model': next }), words['panel.model_save_failed']);
          }}
        >
          {!chosen.models.some((m) => m.id === model.id) && <option value={model.id}>{model.label}</option>}
          {chosen.models.map((m, i) => (
            <option key={m.id} value={i === 0 ? '' : m.id}>
              {m.label}
              {i === 0 ? words['panel.default_suffix'] : ''}
              {needsVision && m.vision === false ? words['panel.no_vision_suffix'] : ''}
            </option>
          ))}
        </select>
        <p className="byok-help">{modelHelp}</p>
      </div>
      <KeyField
        key={chosen.id}
        service={chosen}
        keyRef={keys[chosen.id] ?? null}
        where={own.where === IN_THIS_BROWSER ? words['store.in_this_browser'] : own.where}
        messages={messages}
        Button={Button}
        onSave={async (key) => {
          await own.setKey(chosen.id, key);
          endUndo(); // an Undo now would put an older key back over this one
          await reload();
          setNote(say(words, 'panel.saved', { name: chosen.name }));
        }}
        onForget={() => forget(chosen.id)}
      />
      <OtherKeys services={services} keys={keys} chosen={chosen.id} onForget={forget} messages={messages} Button={Button} />
      {problem && (
        <p role="alert" className="byok-error">
          {problem}
        </p>
      )}
      <p role="status" className="byok-help">
        {note}
        {undo && (
          <>
            {' '}
            <Button
              variant="link"
              label={say(words, 'panel.undo_label', { name: undo.name })}
              onPress={async () => {
                const { service, name } = undo;
                const key = held.current;
                endUndo();
                try {
                  if (key) await own.setKey(service, key);
                  setNote(say(words, 'panel.restored', { name }));
                } catch {
                  setProblem(say(words, 'panel.restore_failed', { name }));
                }
                await reload();
              }}
            >
              {words['panel.undo']}
            </Button>
          </>
        )}
      </p>
    </div>
  );
}
