import type { Html as HtmlTypes } from "effect/ui/html"
import { cn } from "cn"
import { Array as Arr, Schema } from "effect"
import { Head } from "effect/ui"
import { Html } from "effect/ui/html"
import { CircleAlert, CircleCheck } from "lucide"
import { Icon } from "@/components/icons/icon"
import { buttonClass } from "@/components/ui/button"
import {
	CloseTab,
	ConfirmationMessage,
	confirmed,
	type NewsletterAction,
	TellWaitingTab,
} from "@/forms/confirmation"
import { UnsubscribeForm } from "@/forms/newsletter-forms"
import { AppRoute } from "@/routes"
import { noIndex } from "@/seo"

interface NoticeOptions {
	readonly outcome: "success" | "failure"
	readonly title: string
	readonly text: string
	readonly links?: ReadonlyArray<{ readonly href: string; readonly label: string }>
}

const HOME = { href: AppRoute.Home.href(), label: "Return to Homepage" }

const Notice = <M>(h: HtmlTypes.H<M>, { outcome, title, text, links = [HOME] }: NoticeOptions) =>
	h.div.class(cn("mx-auto max-w-md px-4 py-12 text-center")).children(
		h.div
			.class(cn("mb-4 flex justify-center"))
			.children(
				outcome === "success"
					? Icon(h, CircleCheck, cn("h-16 w-16 text-success"))
					: Icon(h, CircleAlert, cn("h-16 w-16 text-destructive")),
			),
		h.h1.class(cn("mb-4 text-2xl font-bold")).children(title),
		h.p.class(cn("mb-6 text-muted-foreground")).children(text),
		h.div.class(cn("space-y-4")).children(
			...Arr.map(links, ({ href, label }) =>
				h.a
					.attr("href", href)
					.class(buttonClass({ variant: "outline", class: cn("w-full") }))
					.children(label),
			),
		),
	)

const successPage = (action: NewsletterAction) =>
	Html.component({
		name: `${action}SuccessPage`,
		/** Whether the tab that asked is still open, which leaves this one with nothing to do. */
		model: Schema.Struct({ isSpare: Schema.Boolean }),
		message: ConfirmationMessage,
		restore: false,
	}).make({
		init: () => ({ isSpare: false }),
		update: {
			FoundWaitingTab: $ => $.evolve({ isSpare: true }).run(CloseTab.make()),
		},
		head: () => [Head.title(confirmed[action].title), noIndex()],
		view: (h, { isSpare }) => {
			const { title, text } = confirmed[action]

			return h.div.onMount(TellWaitingTab({ action })).children(
				Notice(h, {
					outcome: "success",
					title,
					text: isSpare
						? `${text} You can close this tab and go back to the one you started in.`
						: text,
				}),
			)
		},
	})

export const SubscribeSuccessPage = successPage("Subscribe")

export const UnsubscribeSuccessPage = successPage("Unsubscribe")

/** A page that shows the message its address carries. */
const errorPage = (title: string, notice: Pick<NoticeOptions, "title" | "links">) =>
	Html.component({
		name: "NewsletterErrorPage",
		props: Schema.Struct({ message: Schema.String }),
		model: Schema.Null,
		message: Schema.Never,
	}).make({
		init: () => null,
		update: $ => $.model,
		head: () => [Head.title(title), noIndex()],
		view: h => Notice(h, { outcome: "failure", text: h.props.message, ...notice }),
	})

export const SubscribeErrorPage = errorPage("Subscription Failed", { title: "Subscribe Failed" })

export const UnsubscribeErrorPage = errorPage("Unsubscribe Failed", {
	title: "Unsubscribe Failed",
	links: [{ href: AppRoute.Unsubscribe.href(), label: "Try Again" }, HOME],
})

export const UnsubscribePage = Html.component({
	name: "UnsubscribePage",
	model: Schema.Null,
	message: Schema.Never,
}).make({
	init: () => null,
	update: $ => $.model,
	head: () => [Head.title("Newsletter Unsubscribe"), noIndex()],
	view: h =>
		h.div
			.class(cn("mx-auto max-w-xl px-4 py-12"))
			.children(
				h.h1
					.class(cn("mb-6 text-2xl font-extrabold md:text-3xl lg:text-4xl"))
					.children("Unsubscribe from Newsletter"),
				h.p
					.class(cn("mb-6 text-muted-foreground"))
					.children(
						"Enter your email address below. We'll send you a confirmation link to complete the unsubscribe process.",
					),
				UnsubscribeForm(h, {}),
			),
})
