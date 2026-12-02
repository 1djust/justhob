import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:propertystack_mobile/features/owners/domain/owner_model.dart';
import 'package:propertystack_mobile/features/owners/presentation/owner_detail_screen.dart';
import 'package:propertystack_mobile/features/owners/presentation/owners_notifier.dart';
import 'package:propertystack_mobile/features/owners/data/owners_repository.dart';
import 'package:propertystack_mobile/core/network/api_client.dart';

class _StubOwnersNotifier extends OwnersNotifier {
  _StubOwnersNotifier(List<OwnerModel> initial)
      : super(OwnersRepository(ApiClient()), null) {
    state = OwnersState(owners: initial);
  }
}

void main() {
  group('OwnerModel parity with Web Landlord Settings', () {
    test('does not mark bank as Configured when only payoutStrategy is set', () {
      final owner = OwnerModel.fromApiJson({
        'id': 'owner-1',
        'name': 'Ada Landlord',
        'email': 'ada@example.com',
        'payoutStrategy': 'MANAGER_COLLECTS',
        'bankCode': null,
        'accountNumber': null,
        'accountName': null,
        'assignedProperties': [],
        'bankChangeHistory': [],
      });

      expect(owner.hasBankAccount, isFalse);
      expect(owner.setupStatus, 'NOT SET');
      expect(owner.accountStatus, 'Account Pending');
      expect(owner.bankName, isNull);
    });

    test('normalizes legacy bank codes and Wema/ALAT codes like Web', () {
      final owner = OwnerModel.fromApiJson({
        'id': 'owner-2',
        'name': 'Bola Owner',
        'email': 'bola@example.com',
        'bankCode': 'opay',
        'accountNumber': '8123456789',
        'accountName': 'Bola Owner',
      });

      expect(owner.hasBankAccount, isTrue);
      expect(owner.bankName, 'OPay (PayCom)');
      expect(OwnerModel.resolveBankName('212'), 'Wema Bank');
      expect(OwnerModel.resolveBankName('035'), 'ALAT by WEMA');
    });
  });

  group('OwnerDetailScreen matches Web Landlord Settings details', () {
    testWidgets(
      'displays Web sections and excludes Payout Strategy, KYC Status, and Assign Property',
      (tester) async {
        final owner = OwnerModel.fromApiJson({
          'id': 'owner-3',
          'name': 'Chidi Eze',
          'email': 'chidi@example.com',
          'address': '14 Victoria Island, Lagos',
          'occupation': 'Architect',
          'payoutStrategy': 'MANAGER_COLLECTS',
          'bankCode': 'opay',
          'accountNumber': '9012345678',
          'accountName': 'CHIDI EZE',
          'assignedProperties': [
            {
              'id': 'prop-1',
              'name': 'Ikaka Homes',
              'address': 'No 12 Pann Villa',
              'unitInfo': '4 units',
            },
          ],
          'bankChangeHistory': List.generate(
            6,
            (i) => {
              'id': 'req-$i',
              'proposedBankCode': '058',
              'proposedAccountNumber': '012345678$i',
              'proposedAccountName': 'CHIDI ACCOUNT $i',
              'status': i == 0 ? 'APPROVED' : 'REJECTED',
              if (i == 1) 'rejectionReason': 'Wrong account number',
            },
          ),
          'status': 'ACTIVE',
          'inviteAccepted': true,
        });

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              ownersProvider.overrideWith((ref) => _StubOwnersNotifier([owner])),
            ],
            child: MaterialApp(
              home: OwnerDetailScreen(owner: owner),
            ),
          ),
        );
        await tester.pumpAndSettle();

        // Expected Web-aligned sections and values
        expect(find.text('Landlord Settings'), findsOneWidget);
        expect(find.text('PROFILE & CONTACT DETAILS'), findsOneWidget);
        expect(find.text('14 Victoria Island, Lagos'), findsOneWidget);
        expect(find.text('Architect'), findsOneWidget);
        expect(find.text('RENT PAYMENT BANK ACCOUNT'), findsOneWidget);
        expect(
          find.text('Current Active Account (Shown to Tenants)'),
          findsOneWidget,
        );
        expect(find.text('OPay (PayCom)'), findsOneWidget);
        expect(find.text('ASSIGNED PROPERTIES (1)'), findsOneWidget);
        expect(find.text('Ikaka Homes'), findsOneWidget);
        expect(find.text('4 units'), findsOneWidget);
        expect(find.text('BANK CHANGE HISTORY'), findsOneWidget);

        // Shows up to 5 items including proposedAccountName (6th item excluded)
        expect(
          find.textContaining('CHIDI ACCOUNT 0'),
          findsOneWidget,
        );
        expect(
          find.textContaining('CHIDI ACCOUNT 4'),
          findsOneWidget,
        );
        expect(find.textContaining('CHIDI ACCOUNT 5'), findsNothing);
        expect(find.text('Reason: Wrong account number'), findsOneWidget);

        // Removed non-Web / broken mobile sections
        expect(find.text('PAYOUT STRATEGY'), findsNothing);
        expect(find.text('Configure Payout'), findsNothing);
        expect(find.text('KYC Status'), findsNothing);
        expect(find.text('+ Assign Property'), findsNothing);
      },
    );
  });
}
