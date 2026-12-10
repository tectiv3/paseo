# Keyboard shortcuts

A shortcut is two registrations. An action in the action registry (`@/actions`) is
something the app can run; a binding in the keybinding registry (`@/keyboard`)
connects keys to it. `@/keyboard` imports `@/actions`; `@/actions` knows nothing
about keys.

Paseo's own actions and default bindings are in
[`core-actions/internal/actions.ts`](../packages/app/src/core-actions/internal/actions.ts)
and [`bindings.ts`](../packages/app/src/core-actions/internal/bindings.ts).
`CoreActionsProvider` registers both at app start, so Settings, badges and the
Command Center see every core shortcut before any surface mounts. Add a shortcut
through a binding; add platform support through a key source.

An action id such as `paseo/workspace.tab.next` is the only key for dispatch,
badges (`useShortcutKeys`, `Shortcut`), Command Center rows and Settings rows. A
mounted surface supplies behaviour with `useActionHandler(actionId, handler, {
enabled, scope })`; when every handler declines, the action's `run` handles it.
The app shell supplies `run` for the core actions no screen owns
(`APP_SHELL_ACTION_IDS` in
[`app-shell-runs.ts`](../packages/app/src/core-actions/internal/app-shell-runs.ts)).
Every other core action has no `run`, so it runs only while a surface handles it.
Do not give such an action a declining `run`: an action with a `run` counts as
available, and its chords then reserve a first step another shortcut needs.

A handler declines only by returning `{ handled: false }` synchronously. Any other
return, including a promise, counts as handled. Dispatch tries handlers in active
action scopes innermost first, then unscoped handlers while no overlay covers the
app, and the earliest registration wins among equals. Express which handler wins
with `enabled` and scopes rather than relying on mount order.

Finite variants are separate actions: `workspace.tab.next` and
`workspace.tab.previous`, one action per `message-input.*` operation. Only a
binding declared with `Digit` supplies data, as `index`.

Tests that drive real keys through the real table use
`createRecordingCoreRegistries` from `@/core-actions/testing`.

## Badges and routing

Routing runs whenever the app mounts its key sources, independently of layout.
Use `useHardwareKeyboardPresent()` for hints and the Shortcuts settings section.
iOS reads `GCKeyboard.coalesced` and connection notifications. Android watches input
devices and hardware keyboard configuration. Web starts with a fine hover pointer and recognizes the first modified
keydown, including on touch devices. Compact Electron keeps its bindings.

Keyboard navigation needs the sidebar's filtered workspace model even when its visual
panel is hidden. Retain that model while keyboard navigation is active; gating it on
panel visibility leaves number shortcuts with no targets after a compact startup.

Composer send-key customization remains a separate capability. Native retains its
existing Return submission path; advertising its web-only customization would expose
settings the native composer does not implement.

## Native sources

Use the iOS window press stream for hardware keys. `UIKeyCommand` only takes keys
that must bypass the focused text control: composer Return and the top overlay's
Enter and arrows. Keep the stream as the sole shortcut emitter: a command-owned
press is still observed by the window.

The source spike used an iPad Pro 11-inch (M4) simulator on iOS 18.6 with a
`UITextView` first responder. Both `UIWindow.sendEvent` and the root controller's
`pressesBegan` received Cmd+B, Cmd+P and Escape. With Escape registered as a
`UIKeyCommand`, the window observed it and the command handler also ran.

Simulator reserves Cmd+K for Toggle Software Keyboard. Injecting it produced
HID 184 with empty characters rather than K; plain K, Cmd+B and Cmd+P arrived
normally. Keep Simulator input capture off: Send Keyboard Input to Device
prevented synthetic AppleScript input from arriving, including plain text.
For simulator QA, use Cmd+B/P to check delivery and rebind the command center to
Cmd+J to check toggle and rebind behavior. Cmd+K delivery needs a physical iPad.
Simulator also reserves Cmd+1…4, Cmd+Shift+A and Cmd+comma. Exercise those actions
through rebinds. For numeric injection, use AppleScript physical key codes (for example
25 for 9); `keystroke "9"` did not deliver a digit in the QA session.
Simulator exposes a virtual `GCKeyboard` even with Connect Hardware Keyboard off.
Verify the iOS absence case on a physical iPhone.

Hardware Cmd+K does nothing on iPad and Android. The row yields to the terminal
scope on every platform, and the native terminal's hidden `TextInput` has no path
that turns a meta chord into PTY input. On macOS the same chord clears the
scrollback and reaches the PTY; only web has that forwarding path.

Never register Backspace: it would take deletion away from text fields. Changes
to the native module require a native rebuild; an over-the-air JavaScript update
cannot deliver them.

## Overlay ownership

Register keyboard handling with `useOverlayRegistration` from `@/keyboard`.
Pass the surface's open state, layer, handled keys and `onKeyDown`. The highest
layer gets first refusal; the latest registration wins a tie. Native registration
does not need a DOM ref. Web adds focus trapping and restoration through its adapter.
Declaring Tab takes it from the web focus trap and hands it to `onKeyDown`; the command
center rotates its tabs with it. Native sources drop Tab from the declarations.

Capture a global overlay’s layer in state for its opening lifetime. Memo caches can
be discarded or removed by React Compiler; recomputing against the registry lets an
open modal rise above its own children and creates competing focus traps.

Declare Enter and arrow keys only while the surface owns them. Native sources
use the top overlay's declarations to take those keys before text controls edit.
Backspace stays with the focused input. Composition confirmation must not select
an overlay row or submit the composer.

Android modals have their own windows. Observe them through React Native's
`ExtraWindowEventListener` as well as the activity window. The dev client bypasses
Expo's root-container handler, so an activity root-view wrapper misses presses.
A modal can forward an unhandled event into the activity window. Observe the event
once across that nested delivery without retaining recycled Android `KeyEvent`s.
Keep an overlay-owned press consumed through key-up, even if its key-down closes
the overlay; otherwise the modal's default Escape handler can close a second layer.

iOS scene startup installs the observing window after Expo creates its root view.
Keep that integration in the hardware keyboard module's config plugin. Its window
owns both the press stream and the text-control key commands, including above modals.

## Focus scopes

The composer and terminal declare focus with `useKeyboardFocusSurface`. Native
scope derives from those declarations and command-center state. Releasing an old
surface must not clear a newer owner's declaration during a tab switch. Web keeps
its DOM-derived scope.

Escape interrupts an agent only in the message input or an unclaimed surface.
A focused terminal excludes that binding. The source leaves terminal Escape alone;
terminal Escape/Ctrl forwarding is a separate feature.

App bindings usually win over pane-local key handling regardless of which pane kind
has focus. Cmd+K is the exception: its mac row carries `terminal: false`, so a
focused terminal takes the key, clears its scrollback, and sends meta+k to the PTY.
The row has to stop matching instead of being shadowed, because the web source
listens in the capture phase on `window` and would win before xterm. Enter bindings
in the table carry at least two modifiers, because single-modifier Enter is how both
the terminal's enhanced input and the composer's newline/send work. Give a new Enter
row a second modifier rather than narrowing the rule to one scope. The one exception
is the dictation-confirm row, which hands plain
Enter back to the composer when no dictation is running.

Cmd/Ctrl+Shift+Enter toggles maximize for the focused pane. The row carries no
`terminal: false`, so a focused terminal still takes it, and it deliberately preempts
the composer's Shift+Mod+Enter newline path: Shift+Enter already inserts a newline.

Shortcuts do not reach content inside sandboxed frames: the file pane's html and
document previews, and any plugin surface that embeds a frame. A browser pane is not
in that list — its guest preload runs in every frame and forwards the published policy.

## Keys shared with text editing

A binding on a key the platform already uses for editing, such as Cmd/Ctrl+Z for
workspace archive undo, declares `editable: false` and registers its handler with
`isActive` true only while it has work. An inactive handler leaves the key
unhandled, so the pipeline skips `preventDefault` and the platform's own undo runs.
