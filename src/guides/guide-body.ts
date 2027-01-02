import type { GuideImage } from "@/guides/guide"
import type { Drawn } from "@/types/ui"
import type { Scope } from "effect"
import type { Html as HtmlTypes } from "effect/ui/html"
import { cn } from "cn"
import { Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import { Html, Markdown } from "effect/ui/html"
import { DialogTrigger } from "effect/ui/kit"
import { FeaturedImage } from "@/components/featured-image"
import { Dialog } from "@/components/ui/dialog"
import { FeedbackRequest, GuideFeedback, ImageFeedback } from "@/guides/guide-feedback"
import { guides } from "@/guides/guide-query"
import { heldPlace, noTallerThan, sizeOf, widestIn } from "@/guides/image-frame"
import { inlineIslands } from "@/guides/inline-islands"
import * as Lazy from "@/guides/lazy-islands"
import { proseViews } from "@/guides/prose"
import { WithTips } from "@/guides/tips"
import { GuideIslands } from "@/guides/vocabulary"
import { YouTubeEmbed } from "@/guides/youtube-embed"
import { opensViewer, ViewerActions, ZOOM_HELP, ZoomableImage } from "@/guides/zoomable-image"
import { getYouTubeVideoId } from "@/utils/format"
import { getGuideImageVariants } from "@/utils/images/generate-img-attrs"
import richStyles from "@/styles/rich-text.module.css"

const Message = UiSchema.TaggedEnum({
	PressedImage: { id: Schema.String, image: GuideIslands.Image },
	Toggled: { isOpen: Schema.Boolean },
})

type GuideViews = Markdown.Islands<typeof Message.Type, Scope.Scope>

const VIEWER = "guide-image-viewer"

const decodedMarkdownCache = new WeakMap<Markdown.DocumentEncoded, Markdown.Document>()

const documentOf = (encoded: Markdown.DocumentEncoded) => {
	const decoded = decodedMarkdownCache.get(encoded) ?? Markdown.decodeDocument(encoded)

	decodedMarkdownCache.set(encoded, decoded)

	return decoded
}

const imageOptions = (image: GuideImage) => ({
	...sizeOf(image),
	image: image.src,
	variants: getGuideImageVariants(image.src, image.width),
	sizes: "(max-width: 828px) 100vw, 1200px",
})

const placeholder = <M>(h: HtmlTypes.H<M>) => ({
	fallback: ({ _tag }: { readonly _tag: string }): Drawn<M> =>
		_tag === "Failure"
			? h.p.children("This part of the guide didn't load. Refresh the page to try again.")
			: h.div.class(cn("mt-8 aspect-video")).attr("aria-busy", "true"),
})

const Body = Html.component({
	name: "GuideBody",
	props: Schema.Struct({
		guide: guides.schema,
		class: Schema.optionalKey(Schema.String),
	}),
	// What comes before the first line of the guide.
	slots: ["intro"],
	// One viewer serves every image of the guide. It keeps the last one while it fades out.
	model: Schema.Struct({
		isOpen: Schema.Boolean,
		opened: Schema.NullOr(Schema.Struct({ id: Schema.String, image: GuideIslands.Image })),
	}),
	message: Message,
	restore: false,
}).make({
	init: () => ({ isOpen: false, opened: null }),
	update: {
		PressedImage: ($, { id, image }) => $.set({ isOpen: true, opened: { id, image } }),
		Toggled: ($, { isOpen }) => $.evolve({ isOpen }),
	},
	view: (h, { isOpen, opened }) => {
		const { guide, class: className } = h.props

		const written = WithTips(h, guide.tips, ({ Tip, layers }) => {
			const placed = placeholder(h)

			const islands: GuideViews = Markdown.islandsFor(GuideIslands, {
				Image: (h, image, _content, place) => {
					const id = `guide-image-${place}`
					// Reaches only pictures close to square or upright, which would fill the screen.
					const imageStyle = noTallerThan(image, "45rem")

					return h.div
						.class(cn("relative mt-8 w-full"))
						.attr("data-breakout", "")
						.children(
							DialogTrigger(h, {
								element: h.button
									.id(id)
									.class(cn("relative z-20 w-full", opensViewer))
									// The prose styles skip what is inside a slot, so the caption keeps its own color.
									.attr("data-slot", "dialog-trigger"),
								props: { open: isOpen && opened?.id === id, popupId: VIEWER },
								onPress: Message.PressedImage({ id, image }),
							}).children(
								FeaturedImage(h, {
									...imageOptions(image),
									style: imageStyle,
									caption: image.caption,
									alt: image.alt ?? image.caption ?? "",
									class: cn("h-auto cursor-zoom-in rounded-lg"),
								}),
							),
							ImageFeedback(h, {
								key: id,
								props: { image, imageId: id, place: "guide", imageStyle },
							}),
						)
				},
				Carousel: (h, _attributes, _content, place) =>
					Lazy.Carousel(h, {
						...placed,
						key: `carousel-${place}`,
						props: { id: `carousel-${place}`, slides: guide.carousels[place] ?? [] },
					}),
				YouTube: (h, { video, id, title, start }, _content, place) =>
					YouTubeEmbed(h, {
						key: `video-${place}`,
						props: {
							id: id ?? getYouTubeVideoId(video) ?? "",
							title,
							start,
						},
					}),
				ChalkboardCode: h => Lazy.ShatteredVeilCode(h, placed),
				ChemicalTool: (h, { chemical }) =>
					Lazy.AotrtChemicalTool(h, { ...placed, key: chemical, props: { chemical } }),
				DiskPuzzle: h => Lazy.TbfbDiskPuzzle(h, placed),
				DravakarPuzzle: h => Lazy.DravakarPuzzle(h, placed),
				KowakujoSolver: h => Lazy.KowakujoPuzzleSolver(h, placed),
				NumberTool: h => Lazy.AotrtNumberTool(h, placed),
				PillarSolver: h => Lazy.FrozenDawnPillarSolver(h, placed),
				ReckoningCode: h => Lazy.ReckoningCode(h, placed),
				StatueSolver: h => Lazy.ShadowedThroneStatueSolver(h, placed),
				TerminusCode: h => Lazy.TerminusCode(h, placed),
				ValveSolver: h => Lazy.GkValve(h, placed),
			})

			const blocks = Markdown.viewBlocks(h, documentOf(guide.document), {
				views: proseViews(),
				islands,
				inlineIslands: inlineIslands(h, Tip),
			})

			const label = opened?.image.caption ?? opened?.image.alt ?? "Preview Image"

			// The tips and the viewer sit outside the prose, whose styles they shouldn't take.
			return h.div.class(cn("contents")).children(
				h.div
					.id("body")
					.class(
						cn(
							"typeset relative mx-auto w-full max-w-6xl px-4",
							richStyles["body"],
							richStyles["guide"],
							className,
						),
					)
					.children(h.slots.intro, ...blocks),
				layers,
				Dialog(h, {
					id: VIEWER,
					open: isOpen,
					triggerId: opened?.id ?? null,
					onToggle: isOpen => Message.Toggled({ isOpen }),
					title: label,
					hideTitle: true,
					description: ZOOM_HELP,
					hideDescription: true,
					hideClose: true,
					// As wide as the image in it, with room above for the button that closes it.
					class: cn("w-fit max-w-none border-none bg-transparent p-0 ring-0 sm:max-w-none"),
					content: opened !== null && [
						h.button
							.class(cn("rounded-lg"))
							.attrs({
								type: "button",
								"aria-label": "Zoom image",
								style: widestIn(opened.image, "min(100vw - 4rem, 80rem)", "(100dvh - 6rem)"),
							})
							.children(
								// The full file, requested only once the reader opens the image.
								ZoomableImage(h, {
									isShown: isOpen,
									image: opened.image.src,
									...sizeOf(opened.image),
									style: heldPlace(opened.image),
									alt: opened.image.alt ?? "",
									class: cn("h-auto rounded-lg"),
								}),
							),
						ViewerActions(
							h,
							Message.Toggled({ isOpen: false }),
							ImageFeedback(h, {
								key: opened.id,
								props: { image: opened.image, imageId: opened.id, place: "viewer" },
							}),
						),
					],
				}),
			)
		})

		return h.div.class(cn("contents")).children(GuideFeedback(h, {}), written)
	},
})

/** The written part of a guide, with its images, tips and puzzle solvers. */
export const GuideBody = Body.pipe(Component.provide([FeedbackRequest]))
