import { Effect } from "effect"
import { ADSENSE_ACCOUNT } from "@/utils/constants"

/**
 * Adds the AdSense script, which places the ads itself. Run once the app has taken over the page, so
 * the ads neither slow that down nor change the page under it. Built pages only: `vp dev` never waits
 * on Google or shows its ads.
 */
export const loadAds = Effect.sync(() => {
	if (!import.meta.env.PROD) return
	const script = document.createElement("script")

	script.async = true
	script.crossOrigin = "anonymous"
	script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_ACCOUNT}`
	document.head.append(script)
})
