"""Extract verified 512x256 compendium textures from a local UI texture pack.

Usage: python scripts/extract-animal-photos.py <path-to-ttdb_ui.ttpf>
Requires Pillow. The input file is only opened for reading.
"""
import argparse
import hashlib
import json
from pathlib import Path
import struct
import zlib

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]


def block_offset(x, y):
    """BC7 tiles use a 13-bit address with interleaved X and Y coordinates."""
    return sum(((value >> bit) & 1) << pos
               for value, positions in ((x, (0, 2, 5, 7, 9, 11, 12)), (y, (1, 3, 4, 6, 8, 10)))
               for bit, pos in enumerate(positions)) * 16


OFFSETS = [block_offset(x, y) for y in range(64) for x in range(128)]


def read_block(stream, records, index):
    start, end = [(r & 0x3ffffff) * 256 for r in records[index:index + 2]]
    if not 0 < end - start <= 2**22:
        raise ValueError(f"Unexpected block size at {index}")
    stream.seek(start)
    return stream.read(end - start)


def extract(path):
    catalog = json.loads((ROOT / "server/collection_details.json").read_text("utf8"))
    output = ROOT / "runtime/gallery/items"
    images = {}
    with path.open("rb") as stream:
        magic, count, _ = struct.unpack("<4sIQ", stream.read(16))
        if magic != b"RDS5" or not 1 < count < 100000:
            raise ValueError("Unsupported texture pack")
        records = struct.unpack(f"<{count}Q", stream.read(count * 8))
        pages = {(record >> 30) & 0x3fffff: i for i, record in enumerate(records)}
        table = read_block(stream, records, 0)
        if table[:4] != b"ETPF":
            raise ValueError("Missing embedded texture table")
        for key, entry in catalog["animals"]["items"].items():
            if "texture" not in entry:
                continue
            index = entry["texture"]
            dims, fmt, page = struct.unpack_from("<III", table, 16 + 16 * index)
            if (dims, fmt) != (0x3fc1ff, 0x200311):
                raise ValueError(f"Unsupported texture format at {index}")
            packed = read_block(stream, records, pages[page & 0x7fffff])
            if hashlib.sha256(packed).hexdigest() != entry["textureSha256"]:
                raise ValueError(f"Texture {index} differs from the verified game build")
            decoder = zlib.decompressobj()
            raw = decoder.decompress(packed, 512 * 256 + 1)
            if len(raw) != 512 * 256 or not decoder.eof:
                raise ValueError(f"Unexpected decoded size at {index}")
            pixels = b"".join(raw[offset:offset + 16] for offset in OFFSETS)
            images[key] = Image.frombytes("RGBA", (512, 256), pixels, "bcn", (7, "BC7"))
    output.mkdir(parents=True, exist_ok=True)
    for key, image in images.items():
        image.save(output / f"game-{key}.webp", lossless=True)
    print(f"Extracted {len(images)} verified compendium images")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pack", type=Path)
    extract(parser.parse_args().pack)
