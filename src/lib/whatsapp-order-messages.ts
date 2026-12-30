export const defaultWhatsAppTemplates = {
    received: 'Olá {cliente}, seu pedido nº {pedido_id} foi recebido e já estamos preparando tudo! 🍔',
    delivery: 'Boas notícias, {cliente}! Seu pedido nº {pedido_id} acabou de sair para entrega e logo chegará até você! 🛵',
    ready: 'Ei, {cliente}! Seu pedido nº {pedido_id} está prontinho te esperando para retirada. 😊',
};

export interface CompanyWhatsAppTemplates {
    whatsappTemplates?: unknown;
    whatsappMessageTemplates?: unknown;
}

function readTemplates(value: unknown): Record<string, unknown> {
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            return {};
        }
    }
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {};
}

export function getWhatsAppTemplates(company: CompanyWhatsAppTemplates) {
    const saved = readTemplates(company.whatsappTemplates);
    const legacy = readTemplates(company.whatsappMessageTemplates);

    function resolve(key: keyof typeof defaultWhatsAppTemplates) {
        const value = typeof saved[key] === 'string' ? saved[key] : legacy[key];
        return typeof value === 'string' && value.trim() ? value : defaultWhatsAppTemplates[key];
    }

    return { received: resolve('received'), delivery: resolve('delivery'), ready: resolve('ready') };
}

const templateByStatus = new Map<string, keyof typeof defaultWhatsAppTemplates>([
    ['Em preparo', 'received'],
    ['Saiu para entrega', 'delivery'],
    ['Pronto para retirada', 'ready'],
]);

export function getOrderWhatsAppMessage(
    company: CompanyWhatsAppTemplates,
    status: string,
    order: { id: string; customerName?: string },
) {
    const key = templateByStatus.get(status);
    if (!key) return '';

    return getWhatsAppTemplates(company)[key]
        .replace(/\{(cliente|pedido_id)\}/g, (_, field) => field === 'cliente'
            ? order.customerName || 'Cliente'
            : order.id.substring(0, 6).toUpperCase());
}
