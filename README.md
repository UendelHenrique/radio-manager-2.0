# Axia Radio Manager

A aplicação oferece gerenciamento local de rádios e GRAs, relatórios com filtros por período e status e opção de imprimir ou salvar em PDF, com identidade visual Axia.
É compilada com Vite e TypeScript e pode ser executada no GitHub Pages sem servidor, API,
serviço externo ou banco relacional.

## Executar localmente

Requisitos: Node.js 22.12 ou superior.

```bash
npm ci
npm run dev
```

O Vite informa o endereço local no terminal. Para simular o site publicado:

```bash
npm run build
npm run preview
```

Executar os testes locais:

```bash
npm test
```

## Publicar no GitHub Pages

O workflow `.github/workflows/pages.yml` compila e publica automaticamente após cada push
na branch `main`; também pode ser executado manualmente pela aba Actions. O caminho base
do projeto é configurado para `UendelHenrique/radio-manager-2.0`.

## Dados, contas e anexos

- GRAs, rádios e usuários ficam no IndexedDB do navegador atual. Não há sincronização entre
  navegadores ou usuários.
- PDFs e imagens anexados também ficam no IndexedDB; o limite por arquivo é 16 MB.
- No primeiro acesso, crie uma conta de administrador local. Contas adicionais são criadas
  pela tela de gestão de equipe.
- A senha é derivada no navegador; login e papéis organizam a interface, mas não fornecem
  autenticação ou controle de acesso seguro. Uma pessoa com acesso ao navegador pode ler
  ou alterar os dados locais.
- Limpar os dados do site no navegador apaga os registros e anexos. Não existe cópia
  centralizada ou recuperação de dados.
- Os registros e usuários legados não são importados nem incluídos no site. Os arquivos
  publicados são públicos; não coloque dados internos em arquivos estáticos.

## Tecnologias

HTML5, CSS3, TypeScript, Vite, Web Crypto API e IndexedDB. A aplicação não depende de
Python, Flask, APIs ou serviços de terceiros para suas operações básicas.
