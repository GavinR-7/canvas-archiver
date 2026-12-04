# Ed Discussion local archive collector

The collectEdArchive function reads one explicitly selected Ed course. It checks membership before requesting threads. The result contains class-visible text with Ed source URLs, timestamps, nested answers and comments, and a complete or partial receipt. Identity tables, private items, files and embed URLs are excluded. Save output as text or use escaped text rendering.

The collector is standalone. Browser export, scheduling and School import remain separate work. A manual export must map the Ed course to the exact Canvas course and term, write to the chosen local folder, and retain earlier files after a partial read.

The US host and GET routes agree with the existing deadline reader and independently implemented Ed clients. Offset pagination and the thread/document shapes are fixture-tested assumptions. A signed-in check of browser-cookie authentication and the response shape is pending. Requests refuse redirects and leave Ed unchanged. Unsupported formats and exhausted read bounds return partial.

- [Cornell Ed Discussion guide](https://teaching.cornell.edu/learning-technologies/collaboration-tools/discussions/ed-discussion)
- [Ed client source](https://docs.rs/edstem/latest/src/edstem/lib.rs.html)
- [Community Ed API observations](https://github.com/smartspot2/edapi/blob/9199e1001eb04b86bb8f68d0c5f9042453cd1387/docs/api_docs.md)

From the extension directory, run npm run compile, npm test and npm run build. Revert this isolated commit to roll it back.
