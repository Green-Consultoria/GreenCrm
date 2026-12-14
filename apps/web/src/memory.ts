/** O que fica só na memória da aba e precisa sumir quando a conta sai. */
export const rememberedLeadFilters = new Map<number, Record<string, string>>();
/** Onde a pessoa estava na lista de clientes, para voltar da ficha ao mesmo lugar. */
export const rememberedLeadList = new Map<number, { search: string; signature: string; cursors: string[]; scroll: number }>();
export const forgetLocalData = () => {
  rememberedLeadFilters.clear();
  rememberedLeadList.clear();
};
