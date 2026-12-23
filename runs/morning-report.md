# Morning report

Morning report: README.md is out of sync with package.json regarding 'export to PDF' and the `serve` script. Lodash is stale (wanted 4.17.20, latest 4.18.1). SonarQube flagged 1 minor unused variable in src/index.js (rule javascript:S1481).

Fine: Nothing is marked purely fine.
Human needed: README corrections and dependency updates.
Safe Tirion fix: Removing the unused variable in src/index.js. (No fixes have merged; waiting on the SonarQube quality gate.)
