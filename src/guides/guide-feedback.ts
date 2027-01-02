import { cn } from "cn"
import { Effect, Schema, Stream } from "effect"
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
import { viewerAction } from "@/guides/viewer-action"
import { GuideIslands } from "@/guides/vocabulary"
import { hiddenWithViewer } from "@/guides/zoomable-image"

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
							.on("mousedown", () => undefined, { preventDefault: "always" })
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
	TappedImage: {},
	TappedElsewhere: {},
	PressedButton: { triggerId: Schema.String },
	Located: { triggerId: Schema.String, headingId: Schema.NullOr(Schema.String) },
})

/** Finds the heading over an image, which its guide's Markdown doesn't tell it. */
const LocateImage = Command.make(
	"LocateImage",
	{ args: { imageId: Schema.String, triggerId: Schema.String } },
	({ imageId, triggerId }) =>
		Effect.sync(() => {
			const image = document.getElementById(imageId)
			const body = image?.closest(`#${BODY}`) ?? null

			return ImageMessage.Located({
				triggerId,
				headingId: image === null || body === null ? null : headingBefore(body, image),
			})
		}),
)

/** Reports a tap outside the parent of its element. A touch that scrolls the page isn't one, as it is canceled. */
const WatchTapsElsewhere = Mount.makeStream("WatchTapsElsewhere", {}, (element: HTMLElement) =>
	Stream.fromEventListener<PointerEvent>(element.ownerDocument, "pointerup").pipe(
		Stream.filter(
			({ target }) => !(target instanceof Node && element.parentElement?.contains(target) === true),
		),
	),
)

/**
 * Adds an image to the feedback form. In a viewer it is a button. Where images open no viewer, a press
 * on the image in the guide blurs it and shows the button over it, until a press anywhere else.
 */
export const ImageFeedback = Html.component({
	name: "ImageFeedback",
	props: Schema.Struct({
		image: GuideIslands.Image,
		/** The `id` of the image's button in the guide. */
		imageId: Schema.String,
		place: Schema.Literals(["guide", "viewer"]),
		/** The style that sizes the image in the guide, for what lies over it. */
		imageStyle: Schema.optionalKey(Schema.String),
	}),
	model: Schema.Struct({ isAsking: Schema.Boolean }),
	message: ImageMessage,
	reads: { request: { provider: FeedbackRequest, optional: true } },
	restore: false,
}).make({
	init: () => ({ isAsking: false }),
	update: {
		Approached: $ => $.run(feedbackDialog.Preload.make().pipe(Command.asNoop)),
		TappedImage: $ =>
			$.set({ isAsking: !$.model.isAsking }).run(
				feedbackDialog.Preload.make().pipe(Command.asNoop),
			),
		TappedElsewhere: $ => $.set({ isAsking: false }),
		PressedButton: ($, { triggerId }) =>
			$.set({ isAsking: false }).run(LocateImage.make({ imageId: $.props.imageId, triggerId })),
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
	view: (h, { isAsking }) => {
		const { request } = h.reads
		const id = h.id("button")

		if (request === undefined) return h.div.attr("hidden", "")

		const onPress = ImageMessage.PressedButton({ triggerId: id })

		if (h.props.place === "viewer")
			return DialogTrigger(
				Button(h, { variant: "outline", class: viewerAction })
					.id(id)
					.attr("aria-label", "Give feedback on this image")
					.on("pointerenter", ImageMessage.Approached())
					.on("focus", ImageMessage.Approached()),
				{ open: request.isOpen && request.triggerId === id, popupId: DIALOG, onPress },
			).children(Icon(h, MessageCircleHeart), "Feedback")

		return h.div
			.class(cn("absolute inset-x-0 top-0 z-30 mx-auto w-full", hiddenWithViewer))
			.attr("style", h.props.imageStyle)
			.children(
				// Outlives the button over it, so the form gives the focus back to it.
				h.button
					.id(id)
					.class(cn("absolute inset-0 size-full touch-manipulation rounded-lg"))
					.attrs({
						type: "button",
						"aria-label": "Give feedback on this image",
						"aria-expanded": isAsking ? "true" : "false",
						"data-dialog-trigger": DIALOG,
					})
					.on("click", ImageMessage.TappedImage()),
				isAsking &&
					h.div
						.class(
							cn(
								"pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-black/40 backdrop-blur-md transition-opacity duration-200 ease-out starting:opacity-0",
							),
						)
						.onMount(WatchTapsElsewhere().pipe(Mount.map(() => ImageMessage.TappedElsewhere())))
						.children(
							Button(h, {
								variant: "outline",
								size: "lg",
								class: cn(
									"pointer-events-auto h-11 px-4 shadow-lg dark:bg-popover dark:hover:bg-muted starting:scale-95 motion-reduce:starting:scale-100",
								),
							})
								.on("click", onPress)
								.children(Icon(h, MessageCircleHeart), "Add to Feedback Form"),
						),
			)
	},
})
