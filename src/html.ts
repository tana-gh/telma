/** Writes text so that it can be put in HTML, also inside `"..."`. */
export const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
