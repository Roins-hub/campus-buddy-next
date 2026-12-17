"""学校知识库上传文本提取（P1-E1，10-A3；见 ADR-0011）。

- .txt/.md/.csv：按 UTF-8（允许 BOM）解码，整篇作为一个无页码片段；
- .pdf：纯标准库解析（zlib + 内容流文本操作符 + ToUnicode CMap），按页返回；
  扫描件/加密/无可用文本抛 ValueError（由接口转为 422）。
不引入任何第三方 PDF 依赖。
"""

from __future__ import annotations

import re
import zlib
from pathlib import PurePosixPath

TEXT_EXTENSIONS: dict[str, str] = {
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".csv": "text/csv",
}
PDF_CONTENT_TYPE = "application/pdf"
ALLOWED_EXTENSIONS = set(TEXT_EXTENSIONS) | {".pdf"}


def extension_of(filename: str) -> str:
    return PurePosixPath(filename.replace("\\", "/")).suffix.lower()


def content_type_for(ext: str) -> str:
    if ext == ".pdf":
        return PDF_CONTENT_TYPE
    return TEXT_EXTENSIONS.get(ext, "text/plain")


def extract_pages(ext: str, data: bytes) -> list[tuple[int | None, str]]:
    """按扩展名提取文档文本，返回 [(页码或 None, 文本)]；失败抛 ValueError。"""
    if ext == ".pdf":
        try:
            pages = extract_pdf_pages(data)
        except ValueError:
            raise
        except Exception as exc:
            raise ValueError("PDF 解析失败") from exc
        if not pages:
            raise ValueError("PDF 未提取到可用文本（可能为扫描件或已加密）")
        return pages
    if ext in TEXT_EXTENSIONS:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValueError("文本文件必须是 UTF-8 编码") from exc
        text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
        if not text:
            raise ValueError("文件内容为空")
        return [(None, text)]
    raise ValueError("仅支持 .txt/.md/.csv/.pdf 文件")


# ---------------------------------------------------------------------------
# PDF 解析（纯标准库）
# ---------------------------------------------------------------------------
_OBJ_RE = re.compile(r"(\d+)\s+(\d+)\s+obj\b(.*?)\bendobj", re.DOTALL)
_STREAM_KW_RE = re.compile(r"stream\r?\n")
_LENGTH_RE = re.compile(r"/Length\s+(\d+)")
_HEX_RE = re.compile(r"<([0-9A-Fa-f\s]+)>")
_BFCHAR_BLOCK_RE = re.compile(r"beginbfchar(.*?)endbfchar", re.DOTALL)
_BFRANGE_BLOCK_RE = re.compile(r"beginbfrange(.*?)endbfrange", re.DOTALL)
_BFRANGE_ENTRY_RE = re.compile(
    r"<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*(?:<([0-9A-Fa-f\s]+)>|\[([^\]]*)\])",
    re.DOTALL,
)
_FONT_REF_RE = re.compile(r"/([A-Za-z0-9_.+-]+)\s+(\d+)\s+\d+\s+R")


def _load_objects(data: bytes) -> dict[int, str]:
    text = data.decode("latin-1")
    objects: dict[int, str] = {}
    for match in _OBJ_RE.finditer(text):
        objects[int(match.group(1))] = match.group(3)
    return objects


def _split_stream(body: str) -> tuple[str, bytes | None]:
    match = _STREAM_KW_RE.search(body)
    if match is None:
        return body, None
    header = body[: match.start()]
    rest = body[match.end() :]
    length_match = _LENGTH_RE.search(header)
    if length_match is not None:
        length = int(length_match.group(1))
        raw = rest[:length].encode("latin-1")
    else:
        end_idx = rest.rfind("endstream")
        chunk = rest[:end_idx] if end_idx >= 0 else rest
        chunk = chunk.rstrip("\r\n")
        raw = chunk.encode("latin-1")
    return header, raw


def _decode_stream(header: str, raw: bytes) -> bytes:
    if "/FlateDecode" in header:
        try:
            return zlib.decompress(raw)
        except zlib.error:
            return b""
    return raw


def _find_balanced_dict(text: str, start: int) -> tuple[str, int]:
    """从 text[start:]（以 << 开头）提取最外层字典内容与结束位置。"""
    depth = 0
    i = start
    n = len(text)
    while i < n - 1:
        pair = text[i : i + 2]
        if pair == "<<":
            depth += 1
            i += 2
        elif pair == ">>":
            depth -= 1
            i += 2
            if depth == 0:
                return text[start + 2 : i - 2], i
        else:
            i += 1
    return text[start + 2 :], n


def _hex_to_unicode(hex_str: str) -> str:
    cleaned = re.sub(r"\s+", "", hex_str)
    if len(cleaned) % 2:
        cleaned = "0" + cleaned
    try:
        raw = bytes.fromhex(cleaned)
    except ValueError:
        return ""
    if not raw:
        return ""
    try:
        return raw.decode("utf-16-be")
    except UnicodeDecodeError:
        return raw.decode("latin-1", errors="ignore")


def _parse_to_unicode_cmap(data: bytes) -> tuple[int, dict[int, str]]:
    """解析 ToUnicode CMap 的 bfchar/bfrange；返回 (源码字节宽度, 映射)。"""
    text = data.decode("latin-1")
    mapping: dict[int, str] = {}
    for block in _BFCHAR_BLOCK_RE.findall(text):
        tokens = [re.sub(r"\s+", "", item) for item in _HEX_RE.findall(block)]
        for index in range(0, len(tokens) - 1, 2):
            src, dst = tokens[index], tokens[index + 1]
            try:
                mapping[int(src, 16)] = _hex_to_unicode(dst)
            except ValueError:
                continue
    for block in _BFRANGE_BLOCK_RE.findall(text):
        for match in _BFRANGE_ENTRY_RE.finditer(block):
            start_hex, end_hex, dst_hex, array_body = match.groups()
            try:
                start_code = int(re.sub(r"\s+", "", start_hex), 16)
                end_code = int(re.sub(r"\s+", "", end_hex), 16)
            except ValueError:
                continue
            if end_code < start_code or end_code - start_code > 65535:
                continue
            if array_body is not None:
                items = [re.sub(r"\s+", "", item) for item in _HEX_RE.findall(array_body)]
                for offset, item in enumerate(items):
                    mapping[start_code + offset] = _hex_to_unicode(item)
                continue
            dst_clean = re.sub(r"\s+", "", dst_hex or "")
            if not dst_clean:
                continue
            byte_len = max(2, len(dst_clean) // 2)
            try:
                base = int(dst_clean, 16)
            except ValueError:
                continue
            for offset in range(end_code - start_code + 1):
                value = base + offset
                try:
                    raw = value.to_bytes(byte_len, "big")
                    mapping[start_code + offset] = raw.decode("utf-16-be")
                except (OverflowError, UnicodeDecodeError):
                    continue

    code_len = 2
    codespace = re.search(r"begincodespacerange(.*?)endcodespacerange", text, re.DOTALL)
    if codespace is not None:
        tokens = _HEX_RE.findall(codespace.group(1))
        if tokens:
            code_len = max(1, len(re.sub(r"\s+", "", tokens[0])) // 2)
    elif mapping and max(mapping) <= 0xFF:
        code_len = 1
    return code_len, mapping


def _font_name_refs(dict_body: str) -> dict[str, int]:
    return {name: int(num) for name, num in _FONT_REF_RE.findall(dict_body)}


def _font_map_from_resources(resources_text: str, objects: dict[int, str]) -> dict[str, int]:
    idx = resources_text.find("/Font")
    if idx < 0:
        return {}
    after = resources_text[idx + 5 :].lstrip()
    if after.startswith("<<"):
        inner, _ = _find_balanced_dict(after, 0)
        return _font_name_refs(inner)
    match = re.match(r"(\d+)\s+\d+\s+R", after)
    if match is not None:
        obj = objects.get(int(match.group(1)), "")
        return _font_name_refs(obj)
    return {}


def _page_font_map(page_body: str, objects: dict[int, str]) -> dict[str, int]:
    idx = page_body.find("/Resources")
    if idx < 0:
        return {}
    after = page_body[idx + len("/Resources") :].lstrip()
    if after.startswith("<<"):
        content, _ = _find_balanced_dict(after, 0)
        return _font_map_from_resources(content, objects)
    match = re.match(r"(\d+)\s+\d+\s+R", after)
    if match is not None:
        return _font_map_from_resources(objects.get(int(match.group(1)), ""), objects)
    return {}


def _global_font_map(objects: dict[int, str]) -> dict[str, int]:
    result: dict[str, int] = {}
    for body in objects.values():
        if "/Font" in body:
            result.update(_font_map_from_resources(body, objects))
    return result


def _font_cmaps(objects: dict[int, str]) -> dict[int, tuple[int, dict[int, str]]]:
    cmaps: dict[int, tuple[int, dict[int, str]]] = {}
    for num, body in objects.items():
        if not re.search(r"/Type\s*/Font\b", body):
            continue
        match = re.search(r"/ToUnicode\s+(\d+)\s+\d+\s+R", body)
        if match is None:
            continue
        header, raw = _split_stream(objects.get(int(match.group(1)), ""))
        if raw is None:
            continue
        cmap_bytes = _decode_stream(header, raw)
        if cmap_bytes:
            cmaps[num] = _parse_to_unicode_cmap(cmap_bytes)
    return cmaps


_WS = b" \t\r\n\f\x00"
_DELIMS = b"()<>[]{}/%"


def _tokenize_content(data: bytes) -> list[tuple[str, object]]:
    tokens: list[tuple[str, object]] = []
    i = 0
    n = len(data)
    while i < n:
        ch = data[i]
        if ch in _WS:
            i += 1
            continue
        if ch == ord("%"):
            while i < n and data[i] not in (10, 13):
                i += 1
            continue
        if ch == ord("("):
            i += 1
            depth = 1
            buf = bytearray()
            while i < n and depth > 0:
                cur = data[i]
                if cur == ord("\\"):
                    i += 1
                    if i >= n:
                        break
                    esc = data[i]
                    if esc in b"nrtbf":
                        buf.append(
                            {
                                ord("n"): 10,
                                ord("r"): 13,
                                ord("t"): 9,
                                ord("b"): 8,
                                ord("f"): 12,
                            }[esc]
                        )
                        i += 1
                    elif esc in b"()\\":
                        buf.append(esc)
                        i += 1
                    elif 48 <= esc <= 55:
                        digits = bytes([esc])
                        i += 1
                        for _ in range(2):
                            if i < n and 48 <= data[i] <= 55:
                                digits += bytes([data[i]])
                                i += 1
                            else:
                                break
                        buf.append(int(digits, 8) & 0xFF)
                    elif esc in (10, 13):
                        if esc == 13 and i + 1 < n and data[i + 1] == 10:
                            i += 2
                        else:
                            i += 1
                    else:
                        buf.append(esc)
                        i += 1
                elif cur == ord("("):
                    depth += 1
                    buf.append(cur)
                    i += 1
                elif cur == ord(")"):
                    depth -= 1
                    i += 1
                    if depth > 0:
                        buf.append(cur)
                else:
                    buf.append(cur)
                    i += 1
            tokens.append(("str", bytes(buf)))
            continue
        if ch == ord("<"):
            if i + 1 < n and data[i + 1] == ord("<"):
                depth = 0
                while i < n - 1:
                    pair = data[i : i + 2]
                    if pair == b"<<":
                        depth += 1
                        i += 2
                    elif pair == b">>":
                        depth -= 1
                        i += 2
                        if depth == 0:
                            break
                    else:
                        i += 1
                continue
            i += 1
            start = i
            while i < n and data[i] != ord(">"):
                i += 1
            hex_str = re.sub(r"\s+", "", data[start:i].decode("latin-1"))
            if i < n:
                i += 1
            tokens.append(("hex", hex_str))
            continue
        if ch == ord("["):
            tokens.append(("arr_start", None))
            i += 1
            continue
        if ch == ord("]"):
            tokens.append(("arr_end", None))
            i += 1
            continue
        if ch == ord("/"):
            i += 1
            start = i
            while i < n and data[i] not in _WS and data[i] not in _DELIMS:
                i += 1
            tokens.append(("name", data[start:i].decode("latin-1")))
            continue
        if ch in b")>{}":
            i += 1
            continue
        start = i
        while i < n and data[i] not in _WS and data[i] not in _DELIMS:
            i += 1
        word = data[start:i].decode("latin-1")
        if not word:
            i += 1
            continue
        try:
            tokens.append(("num", float(word)))
        except ValueError:
            tokens.append(("op", word))
    return tokens


def _decode_pdf_string(
    kind: str,
    value: object,
    cmap: tuple[int, dict[int, str]] | None,
) -> str:
    if kind == "hex":
        hex_str = str(value)
        if len(hex_str) % 2:
            hex_str += "0"
        try:
            raw = bytes.fromhex(hex_str)
        except ValueError:
            return ""
    else:
        raw = value if isinstance(value, (bytes, bytearray)) else b""
    if cmap is not None:
        code_len, mapping = cmap
        code_len = max(1, code_len)
        output: list[str] = []
        for index in range(0, len(raw) - code_len + 1, code_len):
            code = int.from_bytes(raw[index : index + code_len], "big")
            char = mapping.get(code)
            if char is not None:
                output.append(char)
            elif code_len == 1 and 32 <= code < 127:
                output.append(chr(code))
        return "".join(output)
    if kind == "hex":
        return raw.decode("latin-1", errors="ignore")
    return raw.decode("latin-1", errors="ignore")


def _last_string(operands: list[tuple[str, object]]) -> tuple[str, object] | None:
    for kind, value in reversed(operands):
        if kind in ("str", "hex"):
            return kind, value
    return None


def _extract_text_from_content(
    data: bytes,
    font_map: dict[str, int],
    font_cmaps: dict[int, tuple[int, dict[int, str]]],
) -> str:
    tokens = _tokenize_content(data)
    parts: list[str] = []
    operands: list[tuple[str, object]] = []
    array_stack: list[list[tuple[str, object]]] = []
    current_font: str | None = None

    def newline() -> None:
        if parts and not parts[-1].endswith("\n"):
            parts.append("\n")

    for kind, value in tokens:
        if kind == "arr_start":
            array_stack.append([])
            continue
        if kind == "arr_end":
            if array_stack:
                operands.append(("array", array_stack.pop()))
            continue
        if kind != "op":
            if array_stack:
                array_stack[-1].append((kind, value))
            else:
                operands.append((kind, value))
            continue

        op = str(value)
        cmap = font_cmaps.get(font_map.get(current_font or "", -1))
        if op == "Tf":
            names = [item for k, item in operands if k == "name"]
            if names:
                current_font = str(names[-1])
        elif op == "Tj":
            last = _last_string(operands)
            if last is not None:
                parts.append(_decode_pdf_string(last[0], last[1], cmap))
        elif op == "TJ":
            array = next(
                (item for k, item in reversed(operands) if k == "array"),
                None,
            )
            if isinstance(array, list):
                for item_kind, item_value in array:
                    if item_kind in ("str", "hex"):
                        parts.append(_decode_pdf_string(item_kind, item_value, cmap))
                    elif item_kind == "num" and float(item_value) <= -180:
                        parts.append(" ")
        elif op in ("'", '"'):
            newline()
            last = _last_string(operands)
            if last is not None:
                parts.append(_decode_pdf_string(last[0], last[1], cmap))
        elif op in ("Td", "TD"):
            numbers = [item for k, item in operands if k == "num"]
            if len(numbers) >= 2 and abs(float(numbers[-1])) > 0.01:
                newline()
        elif op in ("T*", "ET"):
            newline()
        operands.clear()
        array_stack.clear()
    return "".join(parts)


def _normalize_text(text: str) -> str:
    lines = [line.rstrip() for line in text.splitlines()]
    result = "\n".join(lines)
    result = re.sub(r"\n{3,}", "\n\n", result)
    return result.strip()


def _extract_page_body(
    body: str,
    objects: dict[int, str],
    font_cmaps: dict[int, tuple[int, dict[int, str]]],
    global_fonts: dict[str, int],
) -> str:
    font_map = _page_font_map(body, objects) or global_fonts
    refs: list[int] = []
    single = re.search(r"/Contents\s+(\d+)\s+\d+\s+R", body)
    if single is not None:
        refs = [int(single.group(1))]
    else:
        array = re.search(r"/Contents\s*\[(.*?)\]", body, re.DOTALL)
        if array is not None:
            refs = [int(ref) for ref in re.findall(r"(\d+)\s+\d+\s+R", array.group(1))]
    streams: list[bytes] = []
    for ref in refs:
        header, raw = _split_stream(objects.get(ref, ""))
        if raw is None:
            continue
        decoded = _decode_stream(header, raw)
        if decoded:
            streams.append(decoded)
    if not streams:
        return ""
    content = b"\n".join(streams)
    return _normalize_text(_extract_text_from_content(content, font_map, font_cmaps))


def _collect_pages(objects: dict[int, str]) -> list[int]:
    page_nums: list[int] = []
    catalog = next(
        (num for num, body in objects.items() if re.search(r"/Type\s*/Catalog\b", body)),
        None,
    )
    if catalog is not None:
        match = re.search(r"/Pages\s+(\d+)\s+\d+\s+R", objects[catalog])
        if match is not None:
            visited: set[int] = set()

            def walk(num: int) -> None:
                if num in visited:
                    return
                visited.add(num)
                body = objects.get(num)
                if body is None:
                    return
                if re.search(r"/Type\s*/Page\b", body) and not re.search(
                    r"/Type\s*/Pages\b", body
                ):
                    page_nums.append(num)
                    return
                kids = re.search(r"/Kids\s*\[(.*?)\]", body, re.DOTALL)
                if kids is not None:
                    for ref in re.findall(r"(\d+)\s+\d+\s+R", kids.group(1)):
                        walk(int(ref))

            walk(int(match.group(1)))
    if not page_nums:
        page_nums = sorted(
            num
            for num, body in objects.items()
            if re.search(r"/Type\s*/Page\b", body)
            and not re.search(r"/Type\s*/Pages\b", body)
        )
    return page_nums


def extract_pdf_pages(data: bytes) -> list[tuple[int | None, str]]:
    if not data.lstrip().startswith(b"%PDF"):
        raise ValueError("不是有效的 PDF 文件")
    objects = _load_objects(data)
    if not objects:
        raise ValueError("PDF 解析失败")
    font_cmaps = _font_cmaps(objects)
    global_fonts = _global_font_map(objects)
    pages: list[tuple[int | None, str]] = []
    for index, num in enumerate(_collect_pages(objects), start=1):
        text = _extract_page_body(objects[num], objects, font_cmaps, global_fonts)
        if text:
            pages.append((index, text))
    if pages:
        return pages
    # 无法分页时回退：汇总所有内容流文本（page 省略）
    fallback: list[str] = []
    for body in objects.values():
        header, raw = _split_stream(body)
        if raw is None:
            continue
        decoded = _decode_stream(header, raw)
        if b"BT" in decoded and (b"Tj" in decoded or b"TJ" in decoded or b"'" in decoded):
            text = _normalize_text(
                _extract_text_from_content(decoded, global_fonts, font_cmaps)
            )
            if text:
                fallback.append(text)
    if fallback:
        return [(None, "\n\n".join(fallback))]
    return []
