// Copied from https://github.com/vsblocks/vsblocks-vm/blob/484281f2466119903a2e502de3bc9fa277551278/src/serialization/sbscript.js
// Keep in sync with the VM when the format changes.
/**
 * @overview
 * Formato ".sbscript": o mesmo projeto de sempre, mas com os blocos separados em um arquivo por aba
 * do Code Editor Tabbing (scripts/<sprite>/<aba>.sbscript). O project.json fica sem os blocos e ganha
 * a chave "sbscript", que diz quais arquivos juntar na hora de carregar.
 *
 * Só funções puras (sem runtime), para servirem tanto ao editor quanto à aba do GitHub.
 */

const FORMAT = 'sbscript';
const VERSION = 1;
const TAB_KEY = 'codeEditorTabbing';
const SCRIPT_DIR = 'scripts';
const DEFAULT_TAB_ID = 'main';

const clone = value => JSON.parse(JSON.stringify(value));

const getStorage = target => (
    (target.extensionStorage && target.extensionStorage[TAB_KEY]) ||
    (target.extensionData && target.extensionData[TAB_KEY]) ||
    null
);

const stampOf = block => (
    block && !Array.isArray(block) && block.mutation && typeof block.mutation.tabId === 'string' ?
        block.mutation.tabId : null
);

const isTopLevel = block => (Array.isArray(block) ? block.length >= 5 : !!(block && block.topLevel));

const VARIABLE_FIELDS = ['VARIABLE', 'LIST', 'BROADCAST_OPTION'];

/**
 * O editor regera algumas coisas toda vez que redesenha os blocos (ID em campos de menu, marca de aba
 * em bloco que não é o topo). Sem tirar isso, todo commit teria mudanças que ninguém fez.
 * @param {object} block bloco serializado
 * @returns {object} cópia sem o ruído
 */
const cleanBlock = block => {
    if (!block || Array.isArray(block)) return block;
    const result = Object.assign({}, block);
    if (block.fields) {
        result.fields = {};
        Object.keys(block.fields).forEach(name => {
            const field = block.fields[name];
            result.fields[name] = field.length === 2 && !VARIABLE_FIELDS.includes(name) ? [field[0]] : field;
        });
    }
    if (block.mutation) {
        const mutation = Object.assign({}, block.mutation);
        delete mutation.tabList;
        if (!block.topLevel) delete mutation.tabId;
        result.mutation = mutation;
        const empty = Object.keys(mutation).every(k => k === 'tagName' || k === 'children') &&
            !(mutation.children && mutation.children.length);
        if (empty) delete result.mutation;
    }
    return result;
};

const readTabList = block => {
    try {
        const list = JSON.parse(block.mutation.tabList);
        return Array.isArray(list) ? list : [];
    } catch (e) {
        return [];
    }
};

/**
 * @param {object} target target serializado
 * @returns {Array<{id: string, name: string}>} abas do target, sempre com pelo menos uma
 */
const getTabs = target => {
    const tabs = [];
    const add = (id, name) => {
        if (typeof id !== 'string' || !id || tabs.some(t => t.id === id)) return;
        tabs.push({id, name: typeof name === 'string' && name ? name : `Tab ${tabs.length + 1}`});
    };
    const storage = getStorage(target);
    if (storage && Array.isArray(storage.tabs)) storage.tabs.forEach(t => t && add(t.id, t.name));
    Object.values(target.blocks || {}).forEach(block => {
        const id = stampOf(block);
        if (!id || !isTopLevel(block) || tabs.some(t => t.id === id)) return;
        const entry = readTabList(block).find(item => Array.isArray(item) && item[0] === id);
        add(id, entry && entry[1]);
    });
    if (!tabs.length) add(DEFAULT_TAB_ID, 'Tab 1');
    return tabs;
};

// todos os blocos de um script, a partir do bloco do topo
const collectScript = (blocks, topId, seen) => {
    const ids = [];
    const stack = [topId];
    while (stack.length) {
        const id = stack.pop();
        if (typeof id !== 'string' || seen.has(id) || !blocks[id]) continue;
        seen.add(id);
        ids.push(id);
        const block = blocks[id];
        if (Array.isArray(block)) continue;
        Object.values(block.inputs || {}).forEach(input => {
            for (let i = input.length - 1; i > 0; i--) stack.push(input[i]);
        });
        stack.push(block.next);
    }
    return ids;
};

const safeName = (name, fallback) => {
    const cleaned = String(name)
        // eslint-disable-next-line no-control-regex
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
        .replace(/^[.\s]+|[.\s]+$/g, '')
        .slice(0, 80);
    return cleaned || fallback;
};

// nomes iguais (ou que só mudam em maiúsculas) ganham " (2)", " (3)"...
const uniqueName = (name, used) => {
    let result = name;
    for (let n = 2; used.has(result.toLowerCase()); n++) result = `${name} (${n})`;
    used.add(result.toLowerCase());
    return result;
};

const stringify = value => `${JSON.stringify(value, null, 2)}\n`;

/**
 * @param {object} source project.json já convertido em objeto (serializado sem compactar IDs)
 * @returns {{project: object, files: Object<string, string>}} project.json sem blocos e os arquivos .sbscript
 */
const split = source => {
    const project = clone(source);
    const files = {};
    const manifest = {version: VERSION, files: [], order: []};
    const usedDirs = new Set();

    project.targets.forEach((target, targetIndex) => {
        const blocks = target.blocks || {};
        const tabs = getTabs(target);
        const byTab = new Map(tabs.map(t => [t.id, {}]));
        const order = [];
        const seen = new Set();
        let loose = 0;

        const addTo = (tabId, id) => {
            let block = blocks[id];
            let key = id;
            if (Array.isArray(block)) {
                // variável/lista solta: o ID muda a cada carregamento, então usa um nome estável
                key = `loose ${++loose}`;
            } else {
                block = cleanBlock(block);
            }
            byTab.get(tabId)[key] = block;
            return key;
        };

        Object.keys(blocks).filter(id => isTopLevel(blocks[id]))
            .forEach(topId => {
                const stamp = stampOf(blocks[topId]);
                const tabId = byTab.has(stamp) ? stamp : tabs[0].id;
                const keys = collectScript(blocks, topId, seen).map(id => addTo(tabId, id));
                order.push(keys[0]);
            });
        // nada se perde: blocos que não pertencem a nenhum script vão para a primeira aba
        Object.keys(blocks).filter(id => !seen.has(id))
            .forEach(id => addTo(tabs[0].id, id));

        manifest.order.push(order);
        target.blocks = {};

        const storage = target.extensionStorage && target.extensionStorage[TAB_KEY];
        if (storage) {
            // onde a tela estava rolada e a aba aberta não entram no histórico
            delete storage.selected;
            if (Array.isArray(storage.tabs)) storage.tabs.forEach(t => delete t.view);
        }

        const hasCode = order.length > 0 || Object.keys(blocks).length > 0;
        if (!hasCode && !storage) return;

        const dir = uniqueName(safeName(target.isStage ? 'Stage' : target.name, 'Sprite'), usedDirs);
        const usedFiles = new Set();
        tabs.forEach(tab => {
            const file = uniqueName(safeName(tab.name, 'Tab'), usedFiles);
            const path = `${SCRIPT_DIR}/${dir}/${file}.sbscript`;
            files[path] = stringify({
                format: FORMAT,
                version: VERSION,
                sprite: target.name,
                tab: {id: tab.id, name: tab.name},
                blocks: byTab.get(tab.id)
            });
            manifest.files.push({path, target: targetIndex, tab: tab.id});
        });
    });

    project.sbscript = manifest;
    return {project, files};
};

/**
 * @param {string} text conteúdo de um .sbscript
 * @param {string} [path] usado só na mensagem de erro
 * @returns {object} o arquivo convertido e conferido
 */
const parseFile = (text, path = 'arquivo') => {
    let data;
    try {
        data = JSON.parse(text);
    } catch (e) {
        throw new Error(`${path}: não é um .sbscript válido (${e.message}).`);
    }
    if (!data || data.format !== FORMAT || !data.blocks || typeof data.blocks !== 'object') {
        throw new Error(`${path}: não é um .sbscript válido.`);
    }
    if (data.version > VERSION) throw new Error(`${path}: feito por uma versão mais nova do editor.`);
    return data;
};

/**
 * Caminho inverso de split.
 * @param {object} source project.json lido (com ou sem a chave "sbscript")
 * @param {Function} readFile (path) => string|Promise<string>, ou null se o arquivo não existe
 * @returns {Promise<object>} project.json completo, como o editor entende
 */
const merge = async (source, readFile) => {
    const manifest = source && source.sbscript;
    if (!manifest) return source;
    if (manifest.version > VERSION) throw new Error('Este projeto foi feito por uma versão mais nova do editor.');

    const project = clone(source);
    delete project.sbscript;
    const collected = project.targets.map(() => new Map());

    for (const entry of manifest.files) {
        const text = await readFile(entry.path);
        if (typeof text !== 'string') throw new Error(`Falta o arquivo ${entry.path} no projeto.`);
        const data = parseFile(text, entry.path);
        const blocks = collected[entry.target];
        if (!blocks) throw new Error(`${entry.path}: aponta para um sprite que não existe.`);

        Object.keys(data.blocks).forEach(id => {
            const block = data.blocks[id];
            // o arquivo manda: mover um script de um .sbscript para outro muda a aba dele
            if (stampOf(block) && isTopLevel(block) && entry.tab !== DEFAULT_TAB_ID) {
                block.mutation.tabId = entry.tab;
            }
            blocks.set(id, block);
        });
    }

    project.targets.forEach((target, i) => {
        const blocks = collected[i];
        const result = {};
        const add = id => {
            if (!blocks.has(id)) return;
            result[id] = blocks.get(id);
            blocks.delete(id);
        };
        // a ordem dos scripts muda a ordem de execução dos "quando...", então é preservada
        ((manifest.order && manifest.order[i]) || []).forEach(add);
        Array.from(blocks.keys()).forEach(add);
        target.blocks = result;
    });

    return project;
};

module.exports = {
    FORMAT,
    VERSION,
    TAB_KEY,
    split,
    merge,
    cleanBlock,
    parseFile,
    getTabs
};
