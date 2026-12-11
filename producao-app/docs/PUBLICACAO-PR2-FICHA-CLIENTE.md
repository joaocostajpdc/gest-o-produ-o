# Publicação do PR #2 (Ficha de Cliente): verificação e recuperação

Preparado a 2026-12-11. Nada disto foi executado em produção.

## 1. Verificação do schema (feita, só leitura)

- O catálogo da base de produção (Neon `gestao-producao`, branch `main`) foi comparado com uma base local criada a partir do `schema.prisma` da `main`. Os resultados são iguais em tabelas, colunas, enums, constraints e índices, com uma exceção: produção tem um índice extra, `clients_externalid_unique`, que duplica `clients_externalId_key`.
- Esse índice extra foi reproduzido numa réplica local, onde depois se correu `prisma db push --accept-data-loss` com o schema do PR. Resultado: foram criadas apenas 3 tabelas (`client_notes`, `client_opportunities`, `sales_document_lines`), os respetivos índices e 2 chaves estrangeiras para `clients`. Não houve nenhum `DROP` nem `ALTER` em tabelas existentes, o índice extra manteve-se e os dados mantiveram-se.
- O build do Render executa `prisma db push` **antes** de `npm run build`. Se o build falhar depois do push, as tabelas novas ficam criadas e continua a correr o código antigo, o que não tem impacto.

## 2. Antes do merge

1. Confirmar que a `main` da base de dados não mudou de schema desde a verificação (repetir a consulta de catálogo).
2. Opcional, recomendado: testar o restauro (secção 4) numa branch descartável do Neon.
3. Preparar as atribuições comerciais. Hoje nenhum dos 2 comerciais do Goldylocks coincide com o nome de um utilizador, e o separador Clientes está lançado para todos. Depois da publicação, **só os administradores veem clientes** até o administrador marcar os comerciais em *Clientes › Atribuições*. Os utilizadores da produção não são afetados nas O.S.
4. Merge do PR #2 para a `main`. O Render publica automaticamente.

## 3. Depois da publicação

- Abrir *Clientes › Atribuições* (administrador), marcar os comerciais e escolher os nomes do Goldylocks. Confirmar o número de clientes de cada um.
- Entrar com um comercial de teste e verificar a lista de clientes, uma ficha, uma O.S. de outro cliente (deve dar "não encontrada") e os relatórios (devem estar vedados).
- Reimportar o relatório de encomendas (XLS) em *Objetivos* e confirmar que o total coincide com o do Goldylocks. As anuladas ficam excluídas.

## 4. Recuperação

Backup: branch Neon `backup-pre-pr2-ficha-cliente-2026-12-11` (`br-orange-union-a6ebjcm4`), copiada da `main` a 2026-12-11 às 15:37 UTC. A branch não tem compute, por isso não pode ser consultada diretamente. O restauro **ainda não foi testado**. A retenção de histórico do projeto é de 6 h, pelo que o restauro para um instante anterior só é possível nessas 6 h.

Escolher o nível mínimo necessário:

**A. Problema só no código (o mais provável).** Reverter o merge na `main` (`git revert -m 1 <merge>`) e deixar o Render publicar. Atenção: com o código antigo, o `db push --accept-data-loss` **apaga as 3 tabelas novas e o seu conteúdo** (notas, oportunidades e linhas importadas). Os dados existentes não são tocados. Para guardar as notas, exportá-las antes do revert.

**B. Problema numa tabela nova.** Corrigir no código ou apagar só a tabela afetada. As tabelas existentes não precisam de restauro.

**C. Dados existentes danificados (improvável, porque o push é só aditivo).**
1. Suspender o serviço `gestao-producao` no Render, para não haver escritas.
2. No Neon, restaurar a branch `main` a partir da branch de backup (*Restore* da `main` para o estado de `br-orange-union-a6ebjcm4`). O Neon guarda o estado anterior da `main` numa branch de segurança.
3. Fazer o revert do merge na `main` do GitHub, antes de retomar o serviço, para o build seguinte não recriar as tabelas.
4. Retomar o serviço e verificar o login, as O.S. e os Objetivos.
5. Tudo o que foi escrito em produção depois das 15:37 UTC de 11/12 perde-se neste cenário. Avaliar se é preferível restaurar só as tabelas afetadas a partir do backup.
