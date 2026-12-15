-- G41: o histórico de auditoria só cresce. Nenhum código da API ou do worker atualiza ou apaga uma linha dele;
-- com o privilégio retirado, uma falha ou uma credencial vazada de um dos dois não reescreve o passado.
-- O dono do banco (migração e carga do legado) continua podendo, por ser quem responde pelo ambiente.
revoke update, delete on green.audit_logs from green_api;
revoke update on green.audit_logs from green_worker;
