/** Read on request through `bot_get`, so a thread that never draws does not carry it. */
export const BOT_DRAWING_GUIDE = `Draw parts with \`bot_save\`: \`draw: [{ kind, name, art }]\`. They join the shared library and go on the bot at once. With a part's \`id\` you redraw it on every bot that wears it; without one you make a new part. \`wear\` picks parts from \`library\` by id. \`removeParts\` deletes them.

Look before you save: render the drawing with \`html_preview\` on a dark and a light background, at 240 px and at 32 px. Fix what is flat, crooked, floating or unreadable, and look again. The first try is rarely good enough.

## What good looks like
The built-in bots are polished, soft, shaded characters, and yours stands next to them. An egg with two dots and a smile is not finished.
- Fill the canvas: a big round head about 70 to 90 wide, a small body or shoulders reaching y 116.
- Make it recognizable by silhouette alone. Pick the one or two things that say who it is (bun and glasses, pointed hat and beard, gills, helmet) and draw them large.
- Build back to front, overlapping generously so nothing floats: back hair or ears, body, head, a shadow where one thing covers another, front hair or hat, cheeks, details, mouth, eyes.
- Shade every large shape with a gradient of three stops: light at the upper left, the color itself, a deeper and slightly shifted tone at the lower right. Flat fills are for small details only.
- Shadows under hair, hats and chins are the same outline moved down, darker, at opacity 0.2. Add one or two soft highlights.
- Curves, not straight edges: C and Q paths, mirrored left and right around x 60.
- A face with charm: eyes as tall ovals with a white sparkle, rosy cheeks, a small smile low on the face. Dark lines only for the face, 2.5 to 4 wide. Hair strands and folds are a darker tone of their own color.
- Three or four hues that contrast, so the head stands apart from the body.
The example below is the level to reach.

## Kinds
- character: the whole body, instead of the built-in one.
- face: eyes and what surrounds them, on any character.
- accessory: worn on any character, at most 3. Scarf, hat, glasses, bun, bow.
- tap, working, waiting, done, failed: how it moves when tapped and when its work changes.
Change only what was asked: a red scarf is one accessory, not a new character. A "grandma" is a character, or a built-in one with a bun and glasses.

## Drawings
\`art\` is one SVG element, \`<svg viewBox="0 0 120 120" ...>\`. Allowed: g, path, circle, ellipse, rect, line, polyline, polygon, defs, linearGradient, radialGradient, stop. Allowed styling: fill, stroke, stroke-width, opacity, transform as attributes. No text, style, class, use, clip, mask, filter, image or animation. Gradients use 0 to 1 coordinates. Up to 120 shapes.

Colors: hex, or the bot's own color through var(--light), var(--base), var(--shade), var(--cap) (an accent). Use those for a creature's body, or for a person's clothes, so the color choice still works, with a fallback for your preview: \`var(--base, #f5b0a5)\`. Eyes and mouth: #2b2540. People keep natural skin and hair colors.

Placement, on the \`<svg>\`, as "x y width":
- data-eyes: the point between the eyes, and the distance between them.
- data-head: the top of the head where a hat sits, and the head's width there.
- data-neck: the middle of the neck where a scarf sits, and its width.
A character needs data-eyes, and head and neck if hats and scarves should fit. A face needs data-eyes. An accessory needs exactly one, where it is attached in your own drawing; it is then moved and scaled to each bot. A tall hat may reach the top of its own canvas; the bot makes room for it. A scarf's end stays above y 116. Built-in heads are about "60 32 65", necks "60 92 62", eyes "60 66 36".

Groups:
- \`<g data-when="open">\` and \`<g data-when="happy">\`: the eyes, normal and delighted. Draw both or neither. Without them a character gets the standard eyes. They follow the pointer, so keep only eyes in them. A face needs both.
- \`<g data-moves="wave" data-pivot="x y">\` sways like a leaf or hair, \`fold\` flaps like a wing or arm. The pivot is where it is attached.

Example character:
<svg viewBox="0 0 120 120" data-eyes="60 66 29" data-head="60 27 66" data-neck="60 97 58"><defs><radialGradient id="skin" cx=".38" cy=".25" r=".85"><stop offset="0" stop-color="#ffe3cf"/><stop offset=".6" stop-color="#f8c3a3"/><stop offset="1" stop-color="#dc9474"/></radialGradient><radialGradient id="hair" cx=".35" cy=".15" r=".95"><stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#e6e2f1"/><stop offset="1" stop-color="#b3abcb"/></radialGradient><linearGradient id="top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--base)"/><stop offset="1" stop-color="var(--shade)"/></linearGradient></defs><g data-moves="wave" data-pivot="60 28"><circle cx="60" cy="17" r="14" fill="url(#hair)"/><path d="M50 15Q60 8 70 15M50 22Q60 15 70 22" fill="none" stroke="#a89fc4" stroke-width="2"/></g><path d="M14 68C8 38 30 21 60 21S112 38 106 68C104 86 94 88 88 80L32 80C26 88 16 86 14 68Z" fill="url(#hair)"/><path d="M14 116Q16 90 60 90T106 116Q60 122 14 116Z" fill="url(#top)"/><path d="M60 33C86 33 95 50 95 68C95 87 80 99 60 99S25 87 25 68C25 50 34 33 60 33Z" fill="url(#skin)"/><path d="M60 38C52 54 38 60 25 64L25 60C27 40 42 30 60 31C78 30 93 40 95 60L95 64C82 60 68 54 60 38Z" fill="#a8583c" opacity=".22"/><path d="M60 34C52 49 39 56 24 60C22 38 42 26 60 28C78 26 98 38 96 60C81 56 68 49 60 34Z" fill="url(#hair)"/><path d="M54 34Q46 46 33 51M66 34Q74 46 87 51" fill="none" stroke="#a89fc4" stroke-width="1.8"/><ellipse cx="35" cy="80" rx="7" ry="4.5" fill="#f0776a" opacity=".55"/><ellipse cx="85" cy="80" rx="7" ry="4.5" fill="#f0776a" opacity=".55"/><circle cx="45.5" cy="66" r="12" fill="#ffffff" opacity=".35"/><circle cx="74.5" cy="66" r="12" fill="#ffffff" opacity=".35"/><path d="M57 65Q60 62 63 65M33 64L26 61M87 64L94 61" fill="none" stroke="#a8672c" stroke-width="2.6"/><circle cx="45.5" cy="66" r="12" fill="none" stroke="#a8672c" stroke-width="2.6"/><circle cx="74.5" cy="66" r="12" fill="none" stroke="#a8672c" stroke-width="2.6"/><path d="M57 78Q60 80 63 78" fill="none" stroke="#c97a5c" stroke-width="2.4"/><path d="M50 85Q60 94 70 85" fill="none" stroke="#5a2a2c" stroke-width="3"/><g data-when="open"><ellipse cx="45.5" cy="66" rx="4.6" ry="6.2" fill="#2b2540"/><ellipse cx="74.5" cy="66" rx="4.6" ry="6.2" fill="#2b2540"/><circle cx="47.2" cy="63.5" r="1.8" fill="#ffffff"/><circle cx="76.2" cy="63.5" r="1.8" fill="#ffffff"/></g><g data-when="happy"><path d="M39.5 68Q45.5 59 51.5 68M68.5 68Q74.5 59 80.5 68" fill="none" stroke="#2b2540" stroke-width="3.6"/></g></svg>

Example accessory:
<svg viewBox="0 0 120 120" data-neck="60 92 62"><defs><linearGradient id="wool" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4505a"/><stop offset="1" stop-color="#b3152b"/></linearGradient></defs><path d="M69 96L85 94L89 110Q81 114 73 112Z" fill="url(#wool)"/><path d="M76 112L75 116M81 112L81.5 116M86 111L87.5 115" fill="none" stroke="#d92a3c" stroke-width="2.6"/><path d="M71 105L87.5 103" fill="none" stroke="#ffd9c9" stroke-width="2.6"/><path d="M28 83Q60 99 92 83Q98 91 94 98Q60 115 26 98Q22 91 28 83Z" fill="url(#wool)"/><path d="M29 87Q60 102 91 87" fill="none" stroke="#ff9a96" stroke-width="2.2"/><path d="M38 95L36 101M49 99L48 105M60 100V106" fill="none" stroke="#8d0f22" stroke-width="1.8" opacity=".55"/><path d="M69 91Q78 86 86 90Q90 98 85 103Q76 107 69 102Q65 96 69 91Z" fill="#e2333f"/><path d="M72 93Q78 90 84 93" fill="none" stroke="#ff9a96" stroke-width="2"/></svg>

## Reactions
\`art\` is JSON: {"ms":700,"poses":[{"y":5,"scaleX":1.1,"scaleY":0.88},{"y":-16,"rotate":8},{"y":0}]}. 200 to 2000 ms, 1 to 10 poses evenly spaced. It starts and ends at rest and plays once; never ask for a loop. x and y in canvas units (-40 to 40), rotate in degrees (-720 to 720), scaleX and scaleY 0.3 to 1.7.

## Pictures
A character may instead be a picture sheet: \`art\` is the absolute path of a PNG or WebP, which works only from a full-access thread. It is laid out like a Codex pet, so a pet's spritesheet from ~/.codex/pets works as is: 1536 by 1872 pixels (2288 with a pet's two extra rows), transparent, 8 frames across, each 192 by 208. Rows from the top: idle 6 frames, moving right 8, moving left 8, waving 4, jumping 5, failed 8, waiting 6, working 6, reviewing 6. Colors, faces, accessories and reactions do not apply to it. Prefer a drawing unless the user has or asks for a picture.`;
