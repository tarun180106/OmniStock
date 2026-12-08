const {
    findOptimalAllocation
} = require("../src/services/reservation.service");

function createStock(nodeId, available, distance) {
    return {
        id: nodeId,
        node_id: nodeId,
        total_stock: available,
        reserved_stock: 0,
        sold_stock: 0,
        safety_stock: 0,
        distance_km: distance
    };
}

describe("Inventory allocation optimizer", () => {

    test("prefers one node over multiple nearer nodes", () => {
        const stocks = [
            createStock(1, 3, 2),
            createStock(2, 8, 5),
            createStock(3, 20, 350)
        ];

        const result = findOptimalAllocation(stocks, 8);

        expect(result).toHaveLength(1);
        expect(result[0].stock.node_id).toBe(2);
        expect(result[0].quantity).toBe(8);
    });

    test("uses the minimum number of nodes when one node is insufficient", () => {
        const stocks = [
            createStock(1, 4, 2),
            createStock(2, 3, 5),
            createStock(3, 10, 350)
        ];

        const result = findOptimalAllocation(stocks, 7);

        expect(result).toHaveLength(1);
        expect(result[0].stock.node_id).toBe(3);
        expect(result[0].quantity).toBe(7);
    });

    test("chooses the lowest distance-weighted allocation among minimum-node combinations", () => {
        const stocks = [
            createStock(1, 5, 2),
            createStock(2, 5, 10),
            createStock(3, 5, 20)
        ];

        const result = findOptimalAllocation(stocks, 10);

        expect(result).toHaveLength(2);

        const allocatedNodes = result.map(
            entry => entry.stock.node_id
        );

        expect(allocatedNodes).toContain(1);
        expect(allocatedNodes).toContain(2);

        expect(
            result.reduce((sum, entry) => sum + entry.quantity, 0)
        ).toBe(10);
    });

    test("returns null when total available stock is insufficient", () => {
        const stocks = [
            createStock(1, 3, 2),
            createStock(2, 4, 5)
        ];

        const result = findOptimalAllocation(stocks, 10);

        expect(result).toBeNull();
    });

    test("respects reserved, sold and safety stock", () => {
        const stocks = [
            {
                id: 1,
                node_id: 1,
                total_stock: 20,
                reserved_stock: 5,
                sold_stock: 3,
                safety_stock: 2,
                distance_km: 5
            }
        ];

        const result = findOptimalAllocation(stocks, 10);

        expect(result).toHaveLength(1);
        expect(result[0].quantity).toBe(10);
    });

    test("rejects more than 15 candidate nodes", () => {
        const stocks = [];

        for (let i = 1; i <= 16; i++) {
            stocks.push(createStock(i, 10, i));
        }

        expect(() => {
            findOptimalAllocation(stocks, 5);
        }).toThrow("Too many fulfilment nodes");
    });

});
