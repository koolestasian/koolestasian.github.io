"""Markdown for author-controlled stories. Only prose tokens carry Studio shortcuts."""
from functools import cache, lru_cache
from html import escape
from io import BytesIO
from pathlib import Path
import re
from xml.etree import ElementTree

from markdown_it import MarkdownIt
from markdown_it.token import Token
from mdit_py_plugins.dollarmath import dollarmath_plugin

VENDOR = Path(__file__).resolve().parent / "vendor"
POST_IMAGE = re.compile(r"assets/posts/(writing-[a-z0-9-]+)/([0-9a-f]{20}\.(?:png|jpg|webp|svg))")


@lru_cache(maxsize=12)
def screen_image(data):
    """Bound large Studio uploads for phones. Keep the full original URL intact."""
    from PIL import Image
    with Image.open(BytesIO(data)) as image:
        width, height = image.size
        if len(data) <= 175_000:
            return width, height, None
        image.thumbnail((1376, 2400), Image.Resampling.LANCZOS)
        out = BytesIO()
        image.save(out, "WEBP", quality=88, method=4)
        return width, height, out.getvalue() if out.tell() < len(data) else None


def responsive_images(body, files):
    first = True

    def decorate(match):
        nonlocal first
        url = match[2]
        if url not in files or not POST_IMAGE.fullmatch(url) or url.endswith(".svg"):
            return match[0]
        width, height, small = screen_image(files[url])
        attrs = f'width="{width}" height="{height}" decoding="async"'
        if not first:
            attrs += ' loading="lazy"'
        first = False
        if small:
            path = url + ".screen.webp"
            files[path] = small
            attrs += f' srcset="{path}"'
        return f'<img {attrs} {match[1]}src="{url}"'

    return re.sub(r'<img (?![^>]*\b(?:width|srcset)=)([^>]*?)src="([^"]+)"', decorate, body)


def clean_image(data, svg):
    """Decode actual image bytes. Never use a supplied filename as a filesystem path."""
    if not 0 < len(data) <= 8_000_000:
        raise ValueError("Choose an image up to 8 MB.")
    if svg:
        source = data.decode("utf-8-sig").replace("\r\n", "\n")
        if "<!DOCTYPE" in source or "<?xml-stylesheet" in source:
            raise ValueError("Export a standalone SVG without a document type or external styles.")
        try:
            root = ElementTree.fromstring(source)
        except ElementTree.ParseError as error:
            raise ValueError(f"Invalid SVG: {error}") from None
        if root.tag not in ("svg", "{http://www.w3.org/2000/svg}svg"):
            raise ValueError("Expected an SVG image.")
        for node in root.iter():
            tag = node.tag.split("}")[-1].lower()
            if tag in ("script", "foreignobject", "iframe", "object", "embed", "set") or tag.startswith("animate"):
                raise ValueError("Upload a static SVG without scripts or embedded documents.")
            for key, value in node.attrib.items():
                key = key.split("}")[-1].lower()
                if key.startswith("on") or key in ("href", "src") and not value.startswith("#"):
                    raise ValueError("Remove SVG event handlers and external links.")
        return source.encode(), "svg"

    from PIL import Image, ImageOps, UnidentifiedImageError
    try:
        image = Image.open(BytesIO(data), formats=["JPEG", "PNG", "WEBP"])
    except (UnidentifiedImageError, Image.DecompressionBombError):
        raise ValueError("Choose a valid PNG, JPEG, WebP or static SVG image.") from None
    with image:
        if image.width * image.height > 24_000_000 or getattr(image, "is_animated", False):
            raise ValueError("Choose a still image up to 24 megapixels.")
        fmt = image.format
        pixels = ImageOps.exif_transpose(image).convert("RGBA" if image.has_transparency_data else "RGB")
        pixels.info.clear()
        output = BytesIO()
        pixels.save(output, fmt, quality=94)
        return output.getvalue(), {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}[fmt]


@cache
def engine():
    from py_mini_racer import MiniRacer
    js = MiniRacer()
    js.eval((VENDOR / "typeset.js").read_text(encoding="utf-8"))
    return js


@lru_cache(maxsize=256)
def typeset(method, source, option):
    from py_mini_racer import JSEvalException
    try:
        return engine().call("typeset." + method, source, option, timeout_sec=2)
    except JSEvalException as error:
        detail = str(error).splitlines()[0].split("KaTeX parse error: ")[-1].replace("\u0332", "")[:200]
        raise ValueError(f"Check your {'equation' if method == 'math' else 'code block'}: {detail}") from None


def highlight(code, language, _attrs):
    # Markdown-it escapes and displays plain code for unknown languages.
    return typeset("highlight", code, language.lower()) if language else ""


md = MarkdownIt("commonmark", {"html": True, "highlight": highlight}).enable(["table", "strikethrough"])
md.use(dollarmath_plugin, allow_labels=False, allow_space=False, allow_digits=False, double_inline=True,
       renderer=lambda source, options: typeset("math", source, options["display_mode"]))
# The plugin uses a div for double dollars mid-sentence, which would close the paragraph.
md.renderer.rules["math_inline_double"] = lambda tokens, i, *_: (
    '<span class="math block">' + typeset("math", tokens[i].content.strip(), True) + '</span>')
md.renderer.rules["table_open"] = lambda *_: '<div class="table-scroll"><table>\n'
md.renderer.rules["table_close"] = lambda *_: '</table></div>\n'


def render_body(item, refs, custom_block, legacy_ids):
    env = {}
    tokens = md.parse(item["story"].strip(), env)
    blocks = []
    for i, token in enumerate(tokens):
        if token.type == "blockquote_open" and (i == 0 or i == 3 and tokens[0].tag == "h2"):
            # Keep a one-line opening lead as the original paragraph, including after a headline.
            if token.map[1] - token.map[0] == 1 and tokens[i + 1].type == "paragraph_open":
                token.hidden = tokens[i + 4].hidden = True
                tokens[i + 1].attrSet("class", "lede")
        if token.type != "inline" or not token.children:
            blocks.append(token)
            continue

        opening = tokens[i - 1]
        paragraph = opening.type == "paragraph_open" and not opening.hidden
        if paragraph and (match := re.fullmatch(r"\{\{([a-z0-9-]+)\}\}", token.content)):
            opening.hidden = tokens[i + 1].hidden = True
            blocks.append(Token("html_block", "", 0, content=custom_block(match[1]) + "\n"))
            continue

        children = token.children
        first = children[0]
        if paragraph and len(children) == 1 and first.type == "image":
            opening.tag = tokens[i + 1].tag = "figure"
            caption = first.attrs.pop("title", "")
            if caption:
                children.append(Token("html_inline", "", 0, content=f"<figcaption>{escape(caption)}</figcaption>"))

        if paragraph or opening.type == "heading_open":
            if opening.tag == "h2" and i == 1:
                opening.attrSet("class", "headline")
            if first.type == "text":
                if paragraph and first.content.startswith("Sources: "):
                    opening.attrSet("class", "sources")
                    first.content = first.content[9:]
                if anchor := re.match(r"\{#([\w-]+)\} ", first.content):
                    opening.attrSet("id", anchor[1])
                    first.content = first.content[anchor.end():]
            if opening.tag == "h2" and i > 1 and not opening.attrGet("id"):
                if old_id := next(legacy_ids, None):
                    opening.attrSet("id", old_id)

        for child in children:
            if child.type == "text":
                if re.search(r"\{\{[a-z0-9-]+\}\}", child.content) and "{{" in token.content:
                    raise ValueError(f"{item['slug']}: put each custom block between blank lines.")
                child.content = child.content.replace("{title}", item["title"])
            elif child.type == "link_open" and child.attrs["href"].startswith("$"):
                key, _, rest = child.attrs["href"][1:].partition("/")
                if key not in refs:
                    raise ValueError(f"Unknown evidence shortcut {key}")
                child.attrSet("href", refs[key] + "/" + rest)
        blocks.append(token)
    return md.renderer.render(blocks, md.options, env).rstrip()
