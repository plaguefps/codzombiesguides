import { Array as Arr, Effect, Schema } from "effect"
import { Command, Component, Mount, UiSchema } from "effect/ui"

/*
 * An emailed link always opens a tab of its own. The tab that asked for it waits here for the news, and
 * the new one passes it on and closes, so the reader is left with the tab they started in.
 */

export const NewsletterAction = Schema.Literals(["Subscribe", "Unsubscribe"])

export type NewsletterAction = typeof NewsletterAction.Type

export const confirmed = {
	Subscribe: {
		title: "Successfully Subscribed",
		text: "You have been successfully subscribed to our newsletter.",
	},
	Unsubscribe: {
		title: "Successfully Unsubscribed",
		text: "You have been successfully unsubscribed from our newsletter. We're sorry to see you go!",
	},
} satisfies Record<NewsletterAction, { readonly title: string; readonly text: string }>

const nameOf = (action: NewsletterAction) => `newsletter-${action}`

/** Holds a lock for as long as this runs. The browser lets go of it for a tab that closes or reloads. */
const holdLock = (name: string) =>
	Effect.callback<never>((_, signal) => {
		// Missing without HTTPS, as in dev over the local network.
		void navigator.locks?.request(name, { mode: "shared" }, () =>
			Effect.runPromiseExit(Effect.never, { signal }),
		)
	})

const hearNews = (name: string) =>
	Effect.callback<void>(resume => {
		const channel = new BroadcastChannel(name)

		channel.onmessage = () => resume(Effect.void)

		return Effect.sync(() => channel.close())
	})

/** Ends once another tab confirms the request. A phone may pause this tab until the reader is back. */
export const AwaitConfirmation = Command.make(
	"AwaitConfirmation",
	{ args: { action: NewsletterAction }, mode: "switch" },
	({ action }) => Effect.raceFirst(hearNews(nameOf(action)), holdLock(nameOf(action))),
)

export const ConfirmationMessage = UiSchema.TaggedEnum({ FoundWaitingTab: {} })

/** Tells the tab that waits for a confirmation, if one is still open. */
export const TellWaitingTab = Mount.make(
	"TellWaitingTab",
	{ args: { action: NewsletterAction } },
	(_: HTMLElement, { action }) =>
		Effect.gen(function* () {
			const name = nameOf(action)
			const locks = yield* Effect.promise(async () => navigator.locks?.query())

			if (!Arr.some(locks?.held ?? [], lock => lock.name === name)) return yield* Effect.never

			const channel = new BroadcastChannel(name)
			channel.postMessage(null)
			channel.close()

			return ConfirmationMessage.FoundWaitingTab()
		}),
)

/** Closes this tab once its message has been read. A browser refuses for a tab that has been to other pages. */
export const CloseTab = Command.make("CloseTab", {}, () =>
	Effect.sleep("3 seconds").pipe(
		Effect.andThen(Effect.sync(() => window.close())),
		Effect.as(Component.noop),
	),
)
