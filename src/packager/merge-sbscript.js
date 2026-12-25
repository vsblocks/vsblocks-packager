import JSZip from "jszip";
import sbscript from "./sbscript";

const isZip = (data) => {
  const bytes = new Uint8Array(data, 0, Math.min(2, data.byteLength));
  return bytes[0] === 0x50 && bytes[1] === 0x4b;
};

/**
 * Projects saved with .sbscript keep their blocks in scripts/<sprite>/<tab>.sbscript, while
 * project.json only has a manifest. The blocks are put back into project.json here, because
 * the rest of the packager only reads project.json and the assets.
 * @param {ArrayBuffer} data project file
 * @returns {Promise<ArrayBuffer>} the same data if it does not use .sbscript, otherwise a new zip
 */
const mergeSbscript = async (data) => {
  if (!isZip(data)) return data;

  const zip = await JSZip.loadAsync(data);
  const projectFile = zip.file("project.json");
  if (!projectFile) return data;

  const text = await projectFile.async("string");
  if (!text.includes('"sbscript"')) return data;
  const json = JSON.parse(text);
  if (!json.sbscript) return data;

  const merged = await sbscript.merge(json, (path) => {
    const file = zip.file(path);
    return file ? file.async("string") : null;
  });

  zip.file("project.json", JSON.stringify(merged));
  for (const { path } of json.sbscript.files) {
    zip.remove(path);
  }
  return zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
};

export default mergeSbscript;
