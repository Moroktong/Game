        return {
          id: ship.id,
          name: ship.name,
          status: ship.mode === 'travel' ? `${location} → ${destination} (${ship.eta} ч)` : `в порту: ${location}`,
          cargo: ship.cargo,
          capacity: ship.capacity,
          // Прибыль корабля — расчётная величина в сотых, показываем в кредитах.
          profit: ship.profit / 100,
          trades: ship.trades,
        };
