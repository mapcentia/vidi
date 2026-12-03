/**
 * Testing the proxy of the configurations that are kept in GC2, which reads them from the v4 API
 *
 * The configurations are those of the fake GC2 (test/fake-gc2/fixtures.js), so the tests are skipped
 * with another GC2.
 */

const {expect} = require(`chai`);
const helpers = require(`./../helpers`);

const URL = `${helpers.API_URL}/gc2/config/${helpers.DATABASE}`;

describe('Configurations of GC2', function () {
    before(function () {
        if (!helpers.USES_FAKE_GC2) this.skip();
    });

    it('should list the published configurations for somebody who is not signed in', async () => {
        const response = await fetch(URL);
        expect(response.status).to.equal(200);
        const configurations = await response.json();
        expect(configurations.map(c => c.key)).to.deep.equal([`configuration_test_1`]);
        expect(configurations[0]).to.include({name: `Test`, published: true});
    });

    it('should give the body of a published configuration', async () => {
        const response = await fetch(`${URL}/configuration_test_1.json`);
        expect(response.status).to.equal(200);
        expect(await response.json()).to.deep.equal({brandName: `From GC2`, enabledExtensions: []});
    });

    it('should refuse a configuration that is not published or not there', async () => {
        expect((await fetch(`${URL}/configuration_hidden_2.json`)).status).to.equal(403);
        expect((await fetch(`${URL}/configuration_none.json`)).status).to.equal(403);
    });
});
