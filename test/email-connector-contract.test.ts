import { runEmailConnectorContract } from './fixtures/email/connector-contract';
import { FakeEmailConnector } from './fixtures/email/fake-connector';

for (const id of ['fake-alpha', 'fake-beta']) {
  runEmailConnectorContract(id, () => ({
    connector: new FakeEmailConnector(id),
    setup: { identity: 'first' },
    secondSetup: { identity: 'second' },
    inboxId: 'primary',
    archiveId: 'archive',
  }));
}
