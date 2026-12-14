/** O que fica só na memória da aba e precisa sumir quando a conta sai. */
export const rememberedLeadFilters = new Map<number, Record<string, string>>();
export const forgetLocalData = () => rememberedLeadFilters.clear();
