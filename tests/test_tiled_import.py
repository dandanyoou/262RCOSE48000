import pytest

from tiled_import import LayoutImportError, parse_layout_json


def test_simple_schema_parses_dimensions_and_entrance_exit():
    data = {
        "venue": {"name": "테스트장", "width": 20, "height": 10},
        "entrance": {"x": 0, "y": 5},
        "exit": {"x": 20, "y": 5},
        "booths": [{"name": "부스1", "x": 5, "y": 2, "w": 3, "h": 2, "stay_type": "체험형"}],
    }
    (w, h), entrance, exit_pt, booths = parse_layout_json(data)
    assert (w, h) == (20.0, 10.0)
    assert entrance == (0.0, 5.0)
    assert exit_pt == (20.0, 5.0)
    assert len(booths) == 1
    assert booths[0]["name"] == "부스1"
    assert booths[0]["stay_type"] == "체험형"


def test_simple_schema_defaults_when_entrance_exit_omitted():
    data = {
        "venue": {"name": "테스트장", "width": 20, "height": 10},
        "booths": [{"name": "부스1", "x": 0, "y": 0}],
    }
    (w, h), entrance, exit_pt, booths = parse_layout_json(data)
    # 입구는 왼쪽 중앙, 출구는 오른쪽 중앙이 기본값이어야 한다
    assert entrance == (0.0, h / 2)
    assert exit_pt == (w, h / 2)
    # w/h/stay_type 생략 시 기본값이 채워져야 한다
    assert booths[0]["w"] == 2.0
    assert booths[0]["h"] == 2.0
    assert booths[0]["stay_type"] == "관람형"


def test_tiled_schema_parses_objectgroup_layers():
    data = {
        "width": 20,
        "height": 10,
        "tilewidth": 1,
        "tileheight": 1,
        "layers": [
            {
                "type": "objectgroup",
                "name": "booths",
                "objects": [
                    {"name": "entrance", "x": 0, "y": 5, "width": 0, "height": 0},
                    {"name": "exit", "x": 20, "y": 5, "width": 0, "height": 0},
                    {
                        "name": "부스A",
                        "x": 5,
                        "y": 2,
                        "width": 3,
                        "height": 2,
                        "properties": [{"name": "stay_type", "value": "판매형"}],
                    },
                ],
            }
        ],
    }
    (w, h), entrance, exit_pt, booths = parse_layout_json(data)
    assert (w, h) == (20.0, 10.0)
    assert entrance == (0.0, 5.0)
    assert exit_pt == (20.0, 5.0)
    assert len(booths) == 1
    assert booths[0]["name"] == "부스A"
    assert booths[0]["stay_type"] == "판매형"


def test_tiled_schema_rejects_map_with_no_booths():
    data = {
        "width": 20,
        "height": 10,
        "layers": [{"type": "objectgroup", "name": "empty", "objects": []}],
    }
    with pytest.raises(LayoutImportError):
        parse_layout_json(data)


def test_tiled_schema_rejects_zero_dimension_map():
    data = {"width": 0, "height": 0, "layers": [{"type": "objectgroup", "objects": [{"name": "부스1", "x": 0, "y": 0}]}]}
    with pytest.raises(LayoutImportError):
        parse_layout_json(data)


def test_unrecognized_schema_raises_error():
    with pytest.raises(LayoutImportError):
        parse_layout_json({"something": "else"})


def test_malformed_simple_schema_raises_value_error():
    data = {
        "venue": {"name": "테스트장", "width": "not-a-number", "height": 10},
        "booths": [],
    }
    with pytest.raises(ValueError):
        parse_layout_json(data)
