"""Check the pristine descriptor before git apply, then allow exactly one field."""
import argparse
from pathlib import Path

from google.protobuf.descriptor_pb2 import FieldDescriptorProto as Field, FileDescriptorSet


NAME = "myamgi_mode_v1"
JSON_NAME = "myamgiModeV1"
NUMBER = 1001


def load(path):
    descriptors = FileDescriptorSet.FromString(path.read_bytes())
    for file in descriptors.file:
        file.ClearField("source_code_info")  # comments and source line offsets
    return descriptors


def request(descriptors):
    message, = (m for file in descriptors.file if file.package == "anki.scheduler"
                for m in file.message_type if m.name == "GetQueuedCardsRequest")
    return message


def check(stock, patched=None):
    msg = request(stock)
    if (any(f.number == NUMBER or f.name == NAME or f.json_name == JSON_NAME
            for f in [*msg.field, *msg.extension])
            or NAME in msg.reserved_name
            or any(r.start <= NUMBER < r.end for r in [*msg.reserved_range, *msg.extension_range])):
        raise ValueError(f"{NAME} or {NUMBER} used/reserved in {msg}")
    if patched is not None:
        expected = FileDescriptorSet()
        expected.CopyFrom(stock)
        request(expected).field.add(name=NAME, json_name=JSON_NAME, number=NUMBER,
                                    type=Field.TYPE_UINT32, label=Field.LABEL_OPTIONAL)
        if expected != patched:
            raise ValueError(f"unexpected descriptor delta, actual request: {request(patched)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pristine", type=Path)
    parser.add_argument("patched", type=Path, nargs="?")
    args = parser.parse_args()
    check(load(args.pristine), load(args.patched) if args.patched else None)
    print("descriptor OK:", NAME, NUMBER, "v1" if args.patched else "available")
