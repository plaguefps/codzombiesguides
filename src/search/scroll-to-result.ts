import { VirtualListScrollTarget, type VirtualListScrollTo } from "effect/ui/kit"

// The list's padding, kept clear around a result the keys bring into view, as `scroll-padding` would.
const EDGE = 8

/** Where a search's list scrolls to show the result the keys moved to. */
export const scrollToResult = ({
	key,
	index,
	from,
	last,
}: {
	readonly key: string
	readonly index: number
	/** The index of the result highlighted before. */
	readonly from: number
	readonly last: VirtualListScrollTo | null
}): VirtualListScrollTo => ({
	// The first result brings what is above it too. Others keep the padding clear on the side they come from.
	target:
		index === 0
			? VirtualListScrollTarget.Offset({ offset: 0 })
			: VirtualListScrollTarget.Key({ key, offset: index > from ? EDGE : -EDGE }),
	align: "nearest",
	behavior: "instant",
	id: Number(last?.id ?? 0) + 1,
})
