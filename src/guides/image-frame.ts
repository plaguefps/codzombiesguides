import type { GuideImage } from "@/guides/guide"
import { Array as Arr, Number as Num, Order } from "effect"

/** What an image without a recorded size is drawn as. */
const FALLBACK = { width: 1920, height: 1080 }

/** The image file's own size. */
export const sizeOf = ({ width, height }: GuideImage) =>
	width === undefined || height === undefined ? FALLBACK : { width, height }

const ratioOf = (image: GuideImage) => {
	const { width, height } = sizeOf(image)

	return width / height
}

/** Holds the image's place until its file loads, whose own shape then counts. */
export const heldPlace = (image: GuideImage) => {
	const { width, height } = sizeOf(image)

	return `aspect-ratio:auto ${width} / ${height}`
}

/**
 * Narrows an image so that it is no taller than `maxHeight`. By its width, as a limit on the height
 * itself would leave the image's box wider than the picture.
 */
export const noTallerThan = (image: GuideImage, maxHeight: string) =>
	`${heldPlace(image)};max-width:calc(${maxHeight} * ${ratioOf(image)})`

/** The width of an image drawn as large as fits in `maxWidth` and `maxHeight`. */
export const widestIn = (image: GuideImage, maxWidth: string, maxHeight: string) =>
	`width:min(${maxWidth}, ${maxHeight} * ${ratioOf(image)})`

/** The tallest frame a carousel takes, so one upright picture doesn't stretch the rest of the row. */
const TALLEST_FRAME = 4 / 3

/** The shape every slide of a carousel shares: its tallest picture's, within reason. */
export const frameOf = (slides: ReadonlyArray<GuideImage>) =>
	Arr.isReadonlyArrayNonEmpty(slides)
		? Math.max(TALLEST_FRAME, Arr.min(Arr.map(slides, ratioOf), Order.Number))
		: FALLBACK.width / FALLBACK.height

const percent = (share: number) => `${Num.round(share * 100, 4)}%`

/**
 * Centers an image in a frame of another shape. The space above and below is a margin, which CSS
 * measures in the frame's width like the image's own.
 */
export const fitIn = (image: GuideImage, frame: number) => {
	const ratio = ratioOf(image)
	const width = Math.min(1, ratio / frame)

	return `${heldPlace(image)};width:${percent(width)};margin-block:${percent((1 / frame - width / ratio) / 2)}`
}
