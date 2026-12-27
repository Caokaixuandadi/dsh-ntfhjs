import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
function Icon({ className, width = 18, height = 18, children }) {
    return (_jsx("svg", { className: className, xmlns: "http://www.w3.org/2000/svg", width: width, height: height, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", focusable: "false", children: children }));
}
export function PlusIcon(props) {
    return (_jsxs(Icon, { ...props, children: [_jsx("path", { d: "M12 5v14" }), _jsx("path", { d: "M5 12h14" })] }));
}
export function BuildingIcon(props) {
    return (_jsxs(Icon, { ...props, children: [_jsx("path", { d: "M4 21V6.5A1.5 1.5 0 0 1 5.5 5h8A1.5 1.5 0 0 1 15 6.5V21" }), _jsx("path", { d: "M15 10h3.5A1.5 1.5 0 0 1 20 11.5V21" }), _jsx("path", { d: "M2.5 21h19" }), _jsx("path", { d: "M8 9h3M8 13h3M8 17h3" }), _jsx("path", { d: "M18 14h.01M18 17.5h.01" })] }));
}
export function FolderIcon(props) {
    return (_jsx(Icon, { ...props, children: _jsx("path", { d: "M3.5 7.5A1.5 1.5 0 0 1 5 6h4.2l2 2.2H19a1.5 1.5 0 0 1 1.5 1.5v7.8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5V7.5Z" }) }));
}
export function ArrowRightIcon(props) {
    return (_jsxs(Icon, { ...props, children: [_jsx("path", { d: "M5 12h14" }), _jsx("path", { d: "M13 6l6 6-6 6" })] }));
}
export function RefreshIcon(props) {
    return (_jsxs(Icon, { ...props, children: [_jsx("path", { d: "M20 11a8 8 0 0 0-14.3-4.9L4 8" }), _jsx("path", { d: "M4 4v4h4" }), _jsx("path", { d: "M4 13a8 8 0 0 0 14.3 4.9L20 16" }), _jsx("path", { d: "M20 20v-4h-4" })] }));
}
export function AlertIcon(props) {
    return (_jsxs(Icon, { ...props, children: [_jsx("path", { d: "M10.3 4.2 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z" }), _jsx("path", { d: "M12 9v4.2" }), _jsx("path", { d: "M12 16.6h.01" })] }));
}
export function InfoIcon(props) {
    return (_jsxs(Icon, { ...props, children: [_jsx("circle", { cx: "12", cy: "12", r: "9" }), _jsx("path", { d: "M12 11v5" }), _jsx("path", { d: "M12 7.6h.01" })] }));
}
export function CloseIcon(props) {
    return (_jsxs(Icon, { ...props, children: [_jsx("path", { d: "M6 6l12 12" }), _jsx("path", { d: "M18 6 6 18" })] }));
}
