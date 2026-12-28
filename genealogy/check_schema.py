"""Check the public dataset against the schema used by Atlas editors."""
import json
from pathlib import Path

from jsonschema import Draft202012Validator


def validate_schema(schema, dataset):
    Draft202012Validator.check_schema(schema)
    validator = Draft202012Validator(
        schema, format_checker=Draft202012Validator.FORMAT_CHECKER
    )
    error = next(validator.iter_errors(dataset), None)
    if error is not None:
        # Report where the problem is without printing the rejected value.
        path = "$"
        for segment in error.absolute_path:
            path += f"[{segment}]" if isinstance(segment, int) else f".{segment}"
        raise ValueError(f"Atlas schema check failed at {path} ({error.validator})")


if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    schema = json.loads((root / "tree.schema.json").read_text(encoding="utf-8"))
    dataset = json.loads((root / "tree.json").read_text(encoding="utf-8"))
    try:
        validate_schema(schema, dataset)
    except ValueError as error:
        raise SystemExit(str(error)) from None
    print("Public Atlas data matches tree.schema.json.")
