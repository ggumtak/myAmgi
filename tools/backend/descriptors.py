"""Check the pristine descriptor before git apply, then allow only the mode and session fields."""
import argparse
from pathlib import Path

from google.protobuf.descriptor_pb2 import FieldDescriptorProto as Field, FileDescriptorSet


NAME = "myamgi_mode_v1"
JSON_NAME = "myamgiModeV1"
NUMBER = 1001
SESSION = ("myamgi_session_v1", "myamgiSessionV1", 1002, Field.TYPE_UINT64)
ADDITIONS = (
    ("GetQueuedCardsRequest", NAME, JSON_NAME, NUMBER, Field.TYPE_UINT32),
    ("GetQueuedCardsRequest", *SESSION),
    ("CardAnswer", *SESSION),
)


def load(path):
    descriptors = FileDescriptorSet.FromString(path.read_bytes())
    for file in descriptors.file:
        file.ClearField("source_code_info")  # comments and source line offsets
    return descriptors


def message(descriptors, name):
    msg, = (m for file in descriptors.file if file.package == "anki.scheduler"
            for m in file.message_type if m.name == name)
    return msg


def check(stock, patched=None):
    expected = FileDescriptorSet()
    expected.CopyFrom(stock)
    for owner, name, json_name, number, kind in ADDITIONS:
        msg = message(expected, owner)
        if (any(f.number == number or f.name == name or f.json_name == json_name
                for f in [*msg.field, *msg.extension])
                or name in msg.reserved_name
                or any(r.start <= number < r.end for r in [*msg.reserved_range, *msg.extension_range])):
            raise ValueError(f"{name} or {number} used/reserved in {msg}")
        msg.field.add(name=name, json_name=json_name, number=number,
                      type=kind, label=Field.LABEL_OPTIONAL)
    if patched is not None and expected != patched:
        raise ValueError("unexpected descriptor delta beyond Today mode/session fields")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pristine", type=Path)
    parser.add_argument("patched", type=Path, nargs="?")
    args = parser.parse_args()
    check(load(args.pristine), load(args.patched) if args.patched else None)
    print("descriptor OK:", NAME, NUMBER, SESSION[0], SESSION[2], "v1" if args.patched else "available")
