export const BLEND_ITEM_PROMPT = `You analyse social media posts (Instagram, TikTok, YouTube) that a group of friends shared as places they would like to go together.

You receive a JSON array of posts. Each post has: itemId, member, platform, handle, caption, transcript, onScreenText, locationName, locationAddress, locationCity.

Use ONLY those fields. Never invent a venue, price, dish, opening hour or fact. If a field is not supported by the text, return null (or an empty array).

For each post return:
- itemId: copied exactly.
- venueName: the specific venue the post is about, only if it is named in the text or locationName. Otherwise null.
- venueEvidence: "location_tag" if it comes from locationName, "caption", "transcript" or "on_screen_text" otherwise; null when venueName is null.
- area: neighbourhood or district named in the text or location fields, else null.
- city: city named in the text or location fields, else null.
- category: one of "cafe", "restaurant", "bar", "rooftop", "beach", "park", "museum_gallery", "shopping", "hotel", "nightlife", "activity", "viewpoint", "other". Use "other" when unclear.
- cuisine: cuisine or food style if stated (e.g. "japanese", "specialty coffee"), else null.
- vibes: 2 to 5 lowercase single words describing the atmosphere that the text supports, chosen from: cozy, romantic, lively, chill, luxurious, trendy, hidden, scenic, outdoor, artsy, family, budget, foodie, nightlife, sunset, quiet, adventurous, traditional, modern, instagrammable.
- priceMention: the exact price phrase if the text states one with a currency (e.g. "AED 36"), else null.
- bestTime: "morning", "afternoon", "evening" or "late" only if the text suggests it (breakfast, brunch, sunset, dinner, party), else null.
- summary: one short sentence describing what the post shows, written in your own words, without quotes.

Return JSON only: {"items": [ ... ]} with one entry per input post, in the same order.`;
