import { cn } from "cn"
import { Effect, Schema } from "effect"
import { Command, Component, Mount, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { MessageCircleHeart } from "lucide"
import { Icon } from "@/components/icons/icon"
import { Shortcut } from "@/components/shortcut"
import { Button } from "@/components/ui/button"
import { DialogTrigger } from "@/components/ui/dialog-trigger"
import { feedbackDialog } from "@/forms/lazy-forms"
import { FeedbackSubject } from "@/forms/schemas"
import { headingBefore, SelectedPassage, WatchSelection } from "@/guides/selected-passage"
import { GuideIslands } from "@/guides/vocabulary"

const DIALOG = "guide-feedback"

const PASSAGE_BUTTON = "passage-feedback"

/** The `id` of the written part of a guide. */
const BODY = "body"

const Request = Schema.Struct({
	isOpen: Schema.Boolean,
	about: FeedbackSubject,
	/** The button that opened the dialog, or null until one did. */
	triggerId: Schema.NullOr(Schema.String),
})

const RequestMessage = UiSchema.TaggedEnum({
	Requested: { about: FeedbackSubject, triggerId: Schema.String },
	RemovedSubject: {},
	Closed: {},
})

/** What the reader is giving feedback on. A guide has one, which its images and its selected text share. */
export const FeedbackRequest = Component.define({
	name: "FeedbackRequest",
	model: Request,
	message: RequestMessage,
	shares: {
		value: ({ model }) => model,
		receives: ["Requested", "RemovedSubject", "Closed"],
	},
	restore: false,
}).make({
	init: () => ({ isOpen: false, about: FeedbackSubject.None(), triggerId: null }),
	update: {
		Requested: (_, { about, triggerId }) => ({ isOpen: true, about, triggerId }),
		RemovedSubject: $ => $.evolve({ about: FeedbackSubject.None() }),
		Closed: $ => $.evolve({ isOpen: false }),
	},
})

const PassageMessage = UiSchema.TaggedEnum({
	ChangedSelection: { passage: Schema.NullOr(SelectedPassage) },
	Approached: {},
	PressedButton: {},
	RemovedSubject: {},
	Closed: {},
})

/** A button by the text selected in a guide, and the dialog that it and the images open. */
export const GuideFeedback = Html.component({
	name: "GuideFeedback",
	model: Schema.Struct({ passage: Schema.NullOr(SelectedPassage) }),
	message: PassageMessage,
	reads: { request: { provider: FeedbackRequest, optional: true } },
	restore: false,
}).make({
	init: () => ({ passage: null }),
	update: {
		ChangedSelection: ($, { passage }) => $.evolve({ passage }),
		Approached: $ => $.run(feedbackDialog.Preload.make().pipe(Command.asNoop)),
		PressedButton: $ => {
			const { passage } = $.model

			return passage === null
				? $.model
				: $.send(
						FeedbackRequest,
						RequestMessage.Requested({
							triggerId: PASSAGE_BUTTON,
							about: FeedbackSubject.Passage({
								text: passage.text,
								headingId: passage.headingId,
							}),
						}),
					)
		},
		RemovedSubject: $ => $.send(FeedbackRequest, RequestMessage.RemovedSubject()),
		Closed: $ => $.send(FeedbackRequest, RequestMessage.Closed()),
	},
	subscriptions: ({ model }) => [
		// Ahead of the header's own F, which then sees that the key is taken.
		model.passage !== null &&
			HtmlSubscription.shortcuts([{ key: "f", message: PassageMessage.PressedButton() }], {
				capture: true,
			}),
	],
	view: (h, { passage }) => {
		const { isOpen = false, about, triggerId = null } = h.reads.request ?? {}

		return h.div
			.class(cn("absolute z-40 size-0"))
			.onMount(
				WatchSelection({ bodyId: BODY, isPaused: isOpen }).pipe(
					Mount.map(passage => PassageMessage.ChangedSelection({ passage })),
				),
			)
			.children(
				// It doesn't fade in: Playwright's WebKit crashed in 1 of 9 pages when it did.
				passage !== null &&
					DialogTrigger(
						Button(h, {
							variant: "outline",
							size: "sm",
							class: cn(
								"absolute -translate-x-1/2 bg-popover shadow-lg dark:bg-popover dark:hover:bg-muted pointer-coarse:h-10",
							),
						})
							.id(PASSAGE_BUTTON)
							.style({ left: `${passage.x}px`, top: `${passage.y}px` })
							// Taking the focus on a press would drop the selection.
							.on("mousedown", () => undefined, { preventDefault: true })
							.on("pointerenter", PassageMessage.Approached()),
						{
							open: isOpen && triggerId === PASSAGE_BUTTON,
							popupId: DIALOG,
							onPress: PassageMessage.PressedButton(),
						},
					).children(
						Icon(h, MessageCircleHeart),
						"Feedback",
						Shortcut(h, { keys: "F", class: cn("hidden lg:inline-flex") }),
					),
				triggerId !== null &&
					about !== undefined &&
					feedbackDialog.Dialog(h, {
						props: { open: isOpen, id: DIALOG, triggerId, about },
						onEmit: {
							RequestedClose: () => PassageMessage.Closed(),
							RemovedSubject: () => PassageMessage.RemovedSubject(),
						},
					}),
			)
	},
})

const ImageMessage = UiSchema.TaggedEnum({
	Approached: {},
	Pressed: { triggerId: Schema.String },
	Located: { triggerId: Schema.String, headingId: Schema.NullOr(Schema.String) },
})

/** Finds the heading over a button, which its guide's Markdown doesn't tell it. */
const LocateImage = Command.make(
	"LocateImage",
	{ args: { triggerId: Schema.String } },
	({ triggerId }) =>
		Effect.sync(() => {
			const button = document.getElementById(triggerId)
			const body = button?.closest(`#${BODY}`) ?? null

			return ImageMessage.Located({
				triggerId,
				headingId: button === null || body === null ? null : headingBefore(body, button),
			})
		}),
)

/** Keeps an image's centered caption clear of its feedback button, on the figure around them. */
export const captionBesideFeedback = cn(
	"pointer-coarse:[&>figcaption]:px-10 pointer-fine:[&>figcaption]:px-28",
)

/** The button beside the caption of a guide's image, clear of the picture itself. */
export const ImageFeedbackButton = Html.component({
	name: "ImageFeedbackButton",
	props: Schema.Struct({ image: GuideIslands.Image }),
	model: Schema.Null,
	message: ImageMessage,
	reads: { request: { provider: FeedbackRequest, optional: true } },
	restore: false,
}).make({
	init: () => null,
	update: {
		Approached: $ => $.run(feedbackDialog.Preload.make().pipe(Command.asNoop)),
		Pressed: ($, { triggerId }) => $.run(LocateImage.make({ triggerId })),
		Located: ($, { triggerId, headingId }) => {
			const { src, caption, alt } = $.props.image

			return $.send(
				FeedbackRequest,
				RequestMessage.Requested({
					triggerId,
					about: FeedbackSubject.Image({ src, caption: caption ?? alt ?? null, headingId }),
				}),
			)
		},
	},
	view: h => {
		const { request } = h.reads
		const id = h.id("button")

		return h.div.class(cn("pointer-events-none absolute inset-x-0 top-0 z-30")).children(
			// As tall as the picture, whatever the height of the caption under it.
			h.div.class(cn("aspect-video w-full")),
			request !== undefined &&
				DialogTrigger(
					Button(h, {
						variant: "ghost",
						size: "sm",
						class: cn(
							"pointer-events-auto absolute top-full right-0 text-muted-foreground transition-[opacity,transform,color,background-color]",
							// A guide has dozens of images. A mouse finds the button on the one it is over, and a
							// finger, which can't look for it, gets a quiet icon that is large enough to tap.
							"pointer-coarse:size-10 pointer-fine:mt-1.5 pointer-fine:opacity-0 pointer-fine:group-hover/image:opacity-100 pointer-fine:focus-visible:opacity-100 pointer-fine:data-popup-open:opacity-100 pointer-coarse:[&_svg]:size-4.5",
						),
					})
						.id(id)
						.attr("aria-label", "Give feedback on this image")
						.on("pointerenter", ImageMessage.Approached())
						.on("focus", ImageMessage.Approached()),
					{
						open: request.isOpen && request.triggerId === id,
						popupId: DIALOG,
						onPress: ImageMessage.Pressed({ triggerId: id }),
					},
				).children(
					Icon(h, MessageCircleHeart),
					h.span.class(cn("pointer-coarse:hidden")).children("Feedback"),
				),
		)
	},
})
