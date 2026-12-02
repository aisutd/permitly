"""
Checks real API answers and mock fixtures against openapi.yaml (the S1 contract).

check_response("/classify", "post", 200, body) finds the schema the contract promises for that
status code and validates the body. A status code the contract does not list fails the check.
"""

import copy
from pathlib import Path

import yaml
from jsonschema import Draft7Validator

SPEC = yaml.safe_load((Path(__file__).resolve().parent.parent / "openapi.yaml").read_text(encoding="utf-8"))


def _resolve(node):
    """Turn an OpenAPI 3.0 schema into plain JSON Schema: inline $ref, nullable -> type list."""
    if isinstance(node, list):
        return [_resolve(item) for item in node]
    if not isinstance(node, dict):
        return node
    if "$ref" in node:
        target = SPEC
        for part in node["$ref"].lstrip("#/").split("/"):
            target = target[part]
        return _resolve(copy.deepcopy(target))
    out = {k: _resolve(v) for k, v in node.items() if k not in ("example", "examples", "format", "description")}
    if out.pop("nullable", False) and "type" in out:
        out["type"] = [out["type"], "null"]
    return out


def _response_schema(path: str, method: str, status: int) -> dict:
    responses = SPEC["paths"][path][method]["responses"]
    if str(status) not in responses:
        raise AssertionError(f"openapi.yaml does not list status {status} for {method.upper()} {path}")
    response = _resolve_ref(responses[str(status)])
    return _resolve(response["content"]["application/json"]["schema"])


def _resolve_ref(node):
    if "$ref" in node:
        target = SPEC
        for part in node["$ref"].lstrip("#/").split("/"):
            target = target[part]
        return target
    return node


def check_response(path: str, method: str, status: int, body) -> None:
    schema = _response_schema(path, method, status)
    errors = sorted(Draft7Validator(schema).iter_errors(body), key=lambda e: list(e.path))
    assert not errors, "Does not match openapi.yaml: " + "; ".join(f"{list(e.path)}: {e.message}" for e in errors[:3])
