/*
 * @author     Martin Høgh
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

import React from 'react';
import PropTypes from 'prop-types';

const PLACEHOLDER = `{
  "fill": {"fill-color": "#ff0000", "fill-opacity": 0.3},
  "line": {
    "line-color": "#ff0000",
    "line-width": 2,
    "text-field": "{name}"
  },
  "circle": {
    "circle-radius": 6,
    "circle-color": ["match", ["get", "type"], "a", "#ff0000", "#0000ff"],
    "text-field": "{name}",
    "text-offset": [0, 1.2]
  },
  "symbol": {
    "icon-image": "/images/marker.svg",
    "icon-size": 0.5
  },
  "glyphs": "https://example.com/fonts/{fontstack}/{range}.pbf"
}`;

const LAYER_KEYS = ['fill', 'line', 'circle', 'symbol'];

/**
 * Style of the layers drawn by MapLibre (vector tile and WebGL layers). It's the counterpart of the
 * style function of vector layers, but the style is JSON with the MapLibre properties for each of
 * the MapLibre layers a layer is drawn with: fill, line, circle and symbol (icons and text).
 */
class MaplibreStyleForm extends React.Component {
    constructor(props) {
        super(props);
        this.state = {
            style: props.initialValue ? JSON.stringify(props.initialValue, null, 2) : '',
            error: null
        };
        this.handleChange = this.handleChange.bind(this);
        this.handleSubmit = this.handleSubmit.bind(this);
    }

    handleChange(event) {
        this.setState({style: event.target.value});
    }

    handleSubmit() {
        let style = null;
        if (this.state.style.trim() !== '') {
            try {
                style = JSON.parse(this.state.style);
            } catch (e) {
                this.setState({error: 'Invalid JSON: ' + e.message});
                return;
            }
            if (typeof style !== 'object' || style === null || Array.isArray(style)) {
                this.setState({error: 'The style must be an object with the keys fill, line, circle and/or symbol'});
                return;
            }
            const unknown = Object.keys(style).filter(key => LAYER_KEYS.indexOf(key) === -1 && key !== 'glyphs');
            if (unknown.length > 0) {
                this.setState({error: 'Unknown key: ' + unknown.join(', ') + '. Use fill, line, circle, symbol and/or glyphs'});
                return;
            }
            const notObjects = LAYER_KEYS.filter(key => key in style && (typeof style[key] !== 'object' || style[key] === null || Array.isArray(style[key])));
            if (notObjects.length > 0) {
                this.setState({error: 'Must be an object with properties: ' + notObjects.join(', ')});
                return;
            }
            if ('glyphs' in style && typeof style.glyphs !== 'string') {
                this.setState({error: 'glyphs must be a URL with {fontstack} and {range}'});
                return;
            }
        }
        const errors = this.props.onChange({
            layerKey: this.props.layerKey,
            style
        }) || [];
        this.setState({error: errors.length > 0 ? errors.join('\n') : null});
    }

    render() {
        return (<div style={{display: 'flex', flexDirection: 'column'}}>
            <div className="form-group" style={{display: 'contents'}}>
                <label>MapLibre style
                    <textarea style={{backgroundColor: '#f5f5f5', color: '#212529', fontFamily: 'monospace'}} className="form-control form-control-sm" rows="10"
                              placeholder={PLACEHOLDER} spellCheck="false"
                              value={this.state.style} onChange={this.handleChange}></textarea>
                </label>
                <small className="text-muted mb-2">
                    JSON with <a href="https://maplibre.org/maplibre-style-spec/layers/" target="_blank" rel="noopener">paint and layout properties</a> for
                    fill (polygons), line (lines and outlines), circle (points) and symbol (icons and text). Expressions can be used.
                    Labels are set with text properties in fill, line or circle, like "text-field": "{'{name}'}".
                    An icon-image is the URL of an image (PNG or SVG) and takes the place of the circle.
                    Text is drawn with the fonts of the browser. Set glyphs to a URL with fonts to use the ones in text-font instead.
                    Leave empty for the default style.
                </small>
            </div>
            {this.state.error ? (<div className="alert alert-danger p-2 mb-2" style={{whiteSpace: 'pre-wrap'}}>{this.state.error}</div>) : null}
            <div className="form-group" style={{display: 'contents'}}>
                <button className="btn btn-sm btn-primary" onClick={this.handleSubmit}>Set</button>
            </div>
        </div>)
    }
}

MaplibreStyleForm.propTypes = {
    layerKey: PropTypes.string.isRequired,
    initialValue: PropTypes.object,
    onChange: PropTypes.func.isRequired,
};

export default MaplibreStyleForm;
